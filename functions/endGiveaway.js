// functions/endGiveaway.js
//
// Ends a giveaway:
//   - Picks N unique random winners from the participants list
//   - Edits the giveaway message: removes the Join button, replaces the
//     container with an "Ended" version showing the winners
//   - DMs the winners
//   - Marks the giveaway as ended in MongoDB
//   - Posts a winner announcement in the channel
//
// Exported as a callable function (the /giveaway end subcommand calls it with the
// interaction):
//   const endGiveaway = require('.../endGiveaway')
//   await endGiveaway(interaction)
//
// Extra helpers attached as properties:
//   endGiveaway.endGiveawayCore(client, giveaway)  — used by the scheduler
//   endGiveaway.pickRandomWinners(participants, n)
//   endGiveaway.buildEndedEmbed(giveaway, winners) — returns a Components V2 payload

const { MessageFlags } = require('discord.js')
const Giveaway = require('../models/Giveaway')
const {
    replyError,
    editReplyAction,
    buildContainer,
} = require('../utils/embeds')

const ENDED_COLOR = 0x2ecc71 // emerald green — success (legacy constant, kept for reference)
const ENDED_NO_WINNERS_COLOR = 0xe74c3c // coral red (legacy constant, kept for reference)

/**
 * Pick `count` unique random winners from `participants`.
 * Deduplicates the input list first.
 *
 * @param {string[]} participants
 * @param {number} count
 * @returns {string[]} array of winner user IDs (may be shorter than `count`
 *                     if there aren't enough unique participants)
 */
function pickRandomWinners(participants, count) {
    const pool = [...new Set(participants || [])].filter(Boolean)
    const n = Math.max(0, Math.min(count || 0, pool.length))
    if (n === 0) return []

    // Fisher–Yates partial shuffle — pick the first n after shuffling
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[pool[i], pool[j]] = [pool[j], pool[i]]
    }
    return pool.slice(0, n)
}

/**
 * Build the Components V2 payload shown when a giveaway ends. The container uses
 * a neutral accent color (giveaway is finished) and shows the winners (or
 * "No valid participants") inline. If a transcript URL is available for this
 * giveaway, a "View Transcript" Link button can be appended via
 * `containers[0].addActionRowComponents(linkRow)` — none is wired today.
 *
 * @param {object} giveaway
 * @param {string[]} winners
 * @returns {{ containers: import('discord.js').ContainerBuilder[], flags: number }}
 */
function buildEndedEmbed(giveaway, winners) {
    const endTimeSeconds = Math.floor(
        new Date(giveaway.endTime).getTime() / 1000
    )
    const hasWinners = Array.isArray(winners) && winners.length > 0
    const winnerText = hasWinners
        ? winners.map((id) => `<@${id}>`).join(', ')
        : 'No valid participants'

    const fields = [
        { name: 'Prize', value: `**${giveaway.prize}**` },
        { name: 'Winners', value: winnerText },
        {
            name: 'Entries',
            value: `**${giveaway.participants?.length ?? 0}**`,
            inline: true,
        },
        { name: 'Host', value: `<@${giveaway.hostedBy}>`, inline: true },
        { name: 'Ended', value: `<t:${endTimeSeconds}:R>`, inline: true },
    ]

    const { containers, flags } = buildContainer({
        color: 'neutral', // giveaway finished — neutral state
        title: '🎉 Giveaway ended',
        description: giveaway.description || null,
        thumbnailUrl: giveaway.thumbnailUrl || null,
        fields,
        footerText: `Giveaway ID: ${giveaway.messageId}`,
    })

    // If a transcript link is available, append it as a Link button row:
    //   const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js')
    //   const linkRow = new ActionRowBuilder().addComponents(
    //     new ButtonBuilder()
    //       .setLabel('View Transcript')
    //       .setStyle(ButtonStyle.Link)
    //       .setURL(transcriptUrl)
    //   )
    //   containers[0].addActionRowComponents(linkRow)

    return { containers, flags }
}

/**
 * Edit a giveaway message into a V2 payload. Giveaway messages posted before
 * the Components V2 migration are classic embeds: those need content/embeds
 * cleared or Discord rejects the V2 flag.
 */
function editGiveawayMessage(message, components) {
    const legacy = !message.flags?.has(MessageFlags.IsComponentsV2)
    return message.edit({
        components,
        flags: MessageFlags.IsComponentsV2,
        ...(legacy ? { content: null, embeds: [] } : {}),
        allowedMentions: { parse: [] },
    })
}

/** Fetch the giveaway's channel + message (nulls when deleted / inaccessible). */
async function fetchGiveawayMessage(client, giveaway) {
    const guild = await client.guilds.fetch(giveaway.guildId).catch(() => null)
    const channel = guild
        ? await guild.channels.fetch(giveaway.channelId).catch(() => null)
        : null
    const message = channel?.messages
        ? await channel.messages.fetch(giveaway.messageId).catch(() => null)
        : null
    return { guild, channel, message }
}

/**
 * Core end logic — used both by the scheduled timeout (via giveawayScheduler)
 * and by the /giveaway end command. Idempotent and race-safe: the DB flip
 * `ended:false -> true` is atomic, so the scheduler and a manual /giveaway end
 * firing together can no longer both draw and announce winners.
 *
 * @param {import('discord.js').Client} client
 * @param {object} giveaway - Giveaway document (mutated with the result)
 * @returns {Promise<boolean>} true if the giveaway was ended in this call
 */
async function endGiveawayCore(client, giveaway) {
    if (!giveaway || giveaway.ended) return false

    const claimed = await Giveaway.findOneAndUpdate(
        { _id: giveaway._id, ended: false },
        { $set: { ended: true, ongoing: false } },
        { new: true }
    )
    if (!claimed) return false

    // Draw from the claimed (fresh) participants list.
    const winners = pickRandomWinners(claimed.participants, claimed.winnerCount)
    await Giveaway.updateOne({ _id: claimed._id }, { $set: { winners } })
    Object.assign(giveaway, {
        ended: true,
        ongoing: false,
        winners,
        participants: claimed.participants,
    })

    try {
        const { clearGiveawayTimeout } = require('./giveawayScheduler')
        clearGiveawayTimeout(giveaway.messageId)
    } catch (err) {
        console.warn(
            '[endGiveaway] Could not clear scheduled timeout:',
            err.message
        )
    }

    // Deleted guild/channel/message: the DB is already final, so nothing
    // retries — just skip the Discord side.
    const { guild, channel, message } = await fetchGiveawayMessage(
        client,
        giveaway
    )
    if (message) {
        const { containers } = buildEndedEmbed(giveaway, winners)
        await editGiveawayMessage(message, containers).catch((err) =>
            console.warn(
                '[endGiveaway] Could not edit giveaway message:',
                err.message
            )
        )
    }

    if (channel?.isTextBased?.()) {
        const content =
            winners.length > 0
                ? `🎉 Congratulations ${winners.map((w) => `<@${w}>`).join(', ')}! You won **${giveaway.prize}**!`
                : `😞 The giveaway for **${giveaway.prize}** ended with no valid participants.`
        await channel
            .send({ content, allowedMentions: { users: winners } })
            .catch((err) =>
                console.warn(
                    '[endGiveaway] Could not post winner announcement:',
                    err.message
                )
            )
    }

    // DM each winner (best-effort — users may have DMs closed)
    const guildName = guild?.name || 'a server'
    for (const winnerId of winners) {
        try {
            const user = await client.users.fetch(winnerId)
            await user.send({
                content: `🎉 You won **${giveaway.prize}** in **${guildName}**! Contact a staff member to claim your prize.`,
            })
        } catch (err) {
            console.warn(
                `[endGiveaway] Could not DM winner ${winnerId}:`,
                err.message
            )
        }
    }

    return true
}

/**
 * Command entry point for `/giveaway end`.
 *
 * @param {import('discord.js').ChatInputCommandInteraction} interaction
 */
async function endGiveaway(interaction) {
    const messageId = interaction.options.getString('message_id')

    if (!messageId) {
        return replyError(
            interaction,
            'Please provide the giveaway message ID.'
        )
    }

    // --- Defer here — all validation passed, now the DB work starts ---
    await interaction.deferReply({ ephemeral: true })

    const giveaway = await Giveaway.findOne({
        messageId,
        guildId: interaction.guild.id,
    })

    if (!giveaway) {
        return editReplyAction(interaction, {
            color: 'error',
            description: `❌  No giveaway in this server with message ID \`${messageId}\`.`,
        })
    }

    if (giveaway.ended) {
        return editReplyAction(interaction, {
            color: 'error',
            description:
                '❌  This giveaway already ended. Use `/giveaway reroll` to pick new winners.',
        })
    }

    const ended = await endGiveawayCore(interaction.client, giveaway)
    if (!ended) {
        return editReplyAction(interaction, {
            color: 'error',
            description:
                '❌  This giveaway already ended. Use `/giveaway reroll` to pick new winners.',
        })
    }

    return editReplyAction(interaction, {
        color: 'success',
        title: '🎉 Giveaway ended',
        fields: [
            { name: 'Prize', value: `**${giveaway.prize}**`, inline: true },
            {
                name: 'Winners',
                value: giveaway.winners.length
                    ? giveaway.winners.map((w) => `<@${w}>`).join(', ')
                    : '*No valid participants*',
            },
        ],
        footerText: `Message ID: ${giveaway.messageId}`,
    })
}

module.exports = endGiveaway
module.exports.endGiveawayCore = endGiveawayCore
module.exports.pickRandomWinners = pickRandomWinners
module.exports.buildEndedEmbed = buildEndedEmbed
module.exports.editGiveawayMessage = editGiveawayMessage
module.exports.fetchGiveawayMessage = fetchGiveawayMessage
module.exports.ENDED_COLOR = ENDED_COLOR
module.exports.ENDED_NO_WINNERS_COLOR = ENDED_NO_WINNERS_COLOR
