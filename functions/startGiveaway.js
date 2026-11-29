// functions/startGiveaway.js
//
// Modern button-based giveaway starter.
//   - Parses duration, prize, winner count, optional role/description/thumbnail
//   - Builds a Components V2 giveaway panel + a "Join Giveaway" button
//   - Posts the message, saves the Giveaway document with the real messageId
//   - Edits the message so the button's customId embeds the messageId
//   - Schedules the end via giveawayScheduler.scheduleGiveawayEnd
//
// The giveaway message itself uses Components V2 (ContainerBuilder) — the container
// is rebuilt on every join/leave update and on end.
//
// Exports:
//   startGiveaway(interaction)         — command entry point (called by /giveaway start)
//   buildGiveawayPayload(giveaway)     — shared ongoing-giveaway Components V2 builder
//   buildJoinButton(messageId, count)  — shared "Join Giveaway" ActionRow builder

const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    PermissionFlagsBits,
} = require('discord.js')
const Giveaway = require('../models/Giveaway')
const { parseDuration } = require('../utils/durations')
const {
    replyError,
    replySuccess,
    editReplyAction,
    buildContainer,
} = require('../utils/embeds')

// Theming
const GIVEAWAY_COLOR = 0xffd700 // gold — celebratory
const FOOTER_HINT = '🎉 Click "Join Giveaway" to enter • Click again to leave'

/**
 * Build the ongoing giveaway Components V2 payload (used at start + on every
 * join/leave update). The container has accent color, title, description (with
 * optional thumbnail), and field blocks for Prize / Winners / Participants /
 * Hosted by / Ends (+ Required Role if any).
 *
 * @param {object} giveaway - Giveaway document (or plain object with the right fields)
 * @returns {{ containers: import('discord.js').ContainerBuilder[], flags: number }}
 */
function buildGiveawayPayload(giveaway) {
    const endTimeMs = new Date(giveaway.endTime).getTime()
    const endTimeSeconds = Math.floor(endTimeMs / 1000)

    const fields = [
        { name: 'Prize', value: `**${giveaway.prize}**` },
        {
            name: 'Winners',
            value: `**${giveaway.winnerCount ?? 1}**`,
            inline: true,
        },
        {
            name: 'Entries',
            value: `**${giveaway.participants?.length ?? 0}**`,
            inline: true,
        },
        { name: 'Host', value: `<@${giveaway.hostedBy}>`, inline: true },
        {
            name: 'Ends',
            value: `<t:${endTimeSeconds}:R> (<t:${endTimeSeconds}:f>)`,
        },
    ]
    if (giveaway.requiredRoleId) {
        fields.push({
            name: 'Required Role',
            value: `<@&${giveaway.requiredRoleId}>`,
        })
    }

    const { containers, flags } = buildContainer({
        color: 'warn', // gold/amber — celebratory
        title: '🎉 Giveaway',
        description: giveaway.description || null,
        thumbnailUrl: giveaway.thumbnailUrl || null,
        fields,
        footerText: FOOTER_HINT,
    })
    return { containers, flags }
}

/**
 * Build the Join Giveaway button row. The customId embeds the messageId so the
 * button handler can look the giveaway up directly without parsing the message.
 *
 * @param {string} messageId
 * @param {number} participantCount
 * @returns {ActionRowBuilder}
 */
function buildJoinButton(messageId, participantCount = 0) {
    const safeCount = Math.max(0, Number(participantCount) || 0)
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(`giveaway_join_${messageId}`)
            .setLabel(`Join Giveaway • ${safeCount}`)
            .setStyle(ButtonStyle.Primary)
    )
}

/**
 * Command entry point for `/giveaway start`.
 */
async function startGiveaway(interaction) {
    // --- Parse + validate options (before defer so replyError works) ---
    const prize = interaction.options.getString('prize')
    const durationStr = interaction.options.getString('duration')
    const winners = interaction.options.getInteger('winners') ?? 1
    const role = interaction.options.getRole('role')
    const description = interaction.options.getString('description')
    const thumbnail = interaction.options.getString('thumbnail')

    if (!prize || !prize.trim()) {
        return replyError(
            interaction,
            'You must provide a prize for the giveaway.'
        )
    }
    if (!durationStr) {
        return replyError(
            interaction,
            'You must provide a duration. Examples: `30s`, `5m`, `2h`, `7d`, `1d12h`.'
        )
    }

    let durationMs
    try {
        durationMs = parseDuration(durationStr)
    } catch (err) {
        return replyError(
            interaction,
            err.message ||
                `Invalid duration \`${durationStr}\`. Use formats like \`30s\`, \`5m\`, \`2h\`, \`7d\`, \`1d12h\`.`
        )
    }
    // parseDuration returns null for "perm" — giveaways must have a real end time
    if (durationMs === null || durationMs <= 0) {
        return replyError(
            interaction,
            'Giveaway duration must be greater than zero (permanent giveaways are not allowed).'
        )
    }

    if (winners < 1) {
        return replyError(interaction, 'Winner count must be at least 1.')
    }

    if (thumbnail && !/^https?:\/\//i.test(thumbnail)) {
        return replyError(
            interaction,
            'Thumbnail must be a valid `http(s)://` URL.'
        )
    }

    const channel = interaction.channel
    const me = interaction.guild?.members.me
    if (
        !channel ||
        !me ||
        !channel
            .permissionsFor(me)
            ?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
            ])
    ) {
        return replyError(
            interaction,
            "I can't post in this channel. Give me **View Channel** and **Send Messages** here first."
        )
    }

    const endTime = new Date(Date.now() + durationMs)
    const hostedBy = interaction.user.id
    const guildId = interaction.guild.id
    const channelId = interaction.channel.id

    // --- Build the in-memory Giveaway doc (we persist it after we have a messageId) ---
    const giveaway = new Giveaway({
        guildId,
        channelId,
        messageId: '__pending__', // temporary; replaced after send
        prize: prize.trim(),
        winnerCount: winners,
        startTime: new Date(),
        endTime,
        hostedBy,
        participants: [],
        winners: [],
        ended: false,
        ongoing: true,
        // @everyone as "required role" means no requirement.
        requiredRoleId: role && role.id !== guildId ? role.id : null,
        description: description ? description : null,
        thumbnailUrl: thumbnail ? thumbnail : null,
    })

    // --- Defer here — all validation passed, now the heavy async work starts ---
    await interaction.deferReply({ ephemeral: true })

    // --- Send the message with a placeholder button (customId doesn't embed messageId yet) ---
    const { containers, flags } = buildGiveawayPayload(giveaway)
    const placeholderRow = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId('giveaway_join_pending')
            .setLabel('Join Giveaway • 0')
            .setStyle(ButtonStyle.Primary)
    )
    containers[0].addActionRowComponents(placeholderRow)

    let giveawayMessage
    try {
        giveawayMessage = await channel.send({
            components: containers,
            flags,
            // V2 text pings: don't ping the host or the required role.
            allowedMentions: { parse: [] },
        })
    } catch (err) {
        console.error('[startGiveaway] Failed to send giveaway message:', err)
        return editReplyAction(interaction, {
            color: 'error',
            description: `❌  Could not post the giveaway message: ${err.message}`,
        })
    }

    // --- Persist the doc with the real messageId ---
    giveaway.messageId = giveawayMessage.id
    try {
        await giveaway.save()
    } catch (err) {
        console.error('[startGiveaway] Failed to save giveaway doc:', err)
        // Try to clean up the orphan message
        try {
            await giveawayMessage.delete()
        } catch {}
        return editReplyAction(interaction, {
            color: 'error',
            description: `❌  Could not save the giveaway to the database: ${err.message}`,
        })
    }

    // --- Edit the message to swap the button with the real customId (embeds messageId) ---
    const realRow = buildJoinButton(
        giveaway.messageId,
        giveaway.participants.length
    )
    try {
        const { containers: editContainers, flags: editFlags } =
            buildGiveawayPayload(giveaway)
        editContainers[0].addActionRowComponents(realRow)
        await giveawayMessage.edit({
            components: editContainers,
            flags: editFlags,
        })
    } catch (err) {
        console.warn(
            '[startGiveaway] Could not update button customId on message:',
            err.message
        )
    }

    // --- Schedule the end ---
    try {
        const { scheduleGiveawayEnd } = require('./giveawayScheduler')
        scheduleGiveawayEnd(interaction.client, giveaway)
    } catch (err) {
        console.error('[startGiveaway] Could not schedule giveaway end:', err)
    }

    return editReplyAction(interaction, {
        color: 'success',
        title: '🎉 Giveaway started',
        description: `In ${channel} · [Jump](${giveawayMessage.url})`,
        fields: [
            { name: 'Prize', value: `**${giveaway.prize}**`, inline: true },
            { name: 'Winners', value: `**${winners}**`, inline: true },
            {
                name: 'Ends',
                value: `<t:${Math.floor(endTime.getTime() / 1000)}:R>`,
                inline: true,
            },
        ],
        footerText: `Message ID: ${giveawayMessage.id}`,
    })
}

module.exports = startGiveaway
module.exports.buildGiveawayPayload = buildGiveawayPayload
module.exports.buildJoinButton = buildJoinButton
module.exports.GIVEAWAY_COLOR = GIVEAWAY_COLOR
module.exports.FOOTER_HINT = FOOTER_HINT
