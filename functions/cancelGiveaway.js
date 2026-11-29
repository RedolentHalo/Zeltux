// functions/cancelGiveaway.js
//
// Cancels an ongoing giveaway WITHOUT picking winners:
//   - Atomically marks it ended + not ongoing (winners stays empty), so a
//     scheduled end firing at the same moment can't also draw winners
//   - Clears the scheduled end-timeout
//   - Edits the giveaway message into a "Cancelled" container (no button)
//
// Command entry point for `/giveaway cancel`.

const Giveaway = require('../models/Giveaway')
const {
    replyError,
    editReplyAction,
    buildContainer,
} = require('../utils/embeds')

const CANCELLED_COLOR = 0xe74c3c // coral red

/**
 * Build the "Cancelled" Components V2 payload.
 *
 * @param {object} giveaway
 * @param {string} cancelledBy - user ID of the staff member who cancelled
 * @returns {{ containers: import('discord.js').ContainerBuilder[], flags: number }}
 */
function buildCancelledEmbed(giveaway, cancelledBy) {
    return buildContainer({
        color: 'error',
        title: '🚫 Giveaway cancelled',
        description: `**${giveaway.prize}** — no winners were drawn.`,
        thumbnailUrl: giveaway.thumbnailUrl || undefined,
        fields: [
            {
                name: 'Entries',
                value: `**${giveaway.participants?.length ?? 0}**`,
                inline: true,
            },
            { name: 'By', value: `<@${cancelledBy}>`, inline: true },
        ],
        footerText: `Giveaway ID: ${giveaway.messageId}`,
    })
}

/**
 * @param {import('discord.js').ChatInputCommandInteraction} interaction
 */
async function cancelGiveaway(interaction) {
    const messageId = interaction.options.getString('message_id')
    if (!messageId) {
        return replyError(
            interaction,
            'Please provide the giveaway message ID.'
        )
    }

    await interaction.deferReply({ ephemeral: true })

    const giveaway = await Giveaway.findOneAndUpdate(
        {
            messageId,
            guildId: interaction.guild.id,
            ended: false,
            ongoing: true,
        },
        { $set: { ended: true, ongoing: false, winners: [] } },
        { new: true }
    )
    if (!giveaway) {
        return editReplyAction(interaction, {
            color: 'error',
            description: `❌  No active giveaway in this server with message ID \`${messageId}\`. See \`/giveaway list\`.`,
        })
    }

    try {
        const { clearGiveawayTimeout } = require('./giveawayScheduler')
        clearGiveawayTimeout(giveaway.messageId)
    } catch (err) {
        console.warn(
            '[cancelGiveaway] Could not clear scheduled timeout:',
            err.message
        )
    }

    const {
        fetchGiveawayMessage,
        editGiveawayMessage,
    } = require('./endGiveaway')
    const { message } = await fetchGiveawayMessage(interaction.client, giveaway)
    if (message) {
        const { containers } = buildCancelledEmbed(
            giveaway,
            interaction.user.id
        )
        await editGiveawayMessage(message, containers).catch((err) =>
            console.warn(
                '[cancelGiveaway] Could not edit giveaway message:',
                err.message
            )
        )
    }

    return editReplyAction(interaction, {
        color: 'error',
        title: '🚫 Giveaway cancelled',
        description: `**${giveaway.prize}** — no winners were drawn.`,
        footerText: `Message ID: ${giveaway.messageId}`,
    })
}

module.exports = cancelGiveaway
module.exports.buildCancelledEmbed = buildCancelledEmbed
module.exports.CANCELLED_COLOR = CANCELLED_COLOR
