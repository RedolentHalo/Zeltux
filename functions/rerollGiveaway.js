// functions/rerollGiveaway.js
//
// Re-picks winners for an ENDED giveaway (using the existing participants list)
// and edits the giveaway message with the new winners. Also posts a fresh
// announcement in the channel and DMs the new winners.
//
// Command entry point for `/giveaway reroll`.

const Giveaway = require('../models/Giveaway')
const { replyError, editReplyAction } = require('../utils/embeds')

/**
 * @param {import('discord.js').ChatInputCommandInteraction} interaction
 */
async function rerollGiveaway(interaction) {
    const messageId = interaction.options.getString('message_id')

    if (!messageId) {
        return replyError(
            interaction,
            'Please provide the giveaway message ID.'
        )
    }

    // --- Defer here — all validation passed, now the DB work starts ---
    await interaction.deferReply({ ephemeral: true })

    // Only ended giveaways can be rerolled
    const giveaway = await Giveaway.findOne({
        messageId,
        guildId: interaction.guild.id,
        ended: true,
    })

    if (!giveaway) {
        return editReplyAction(interaction, {
            color: 'error',
            description: `❌  No ended giveaway in this server with message ID \`${messageId}\`. Use \`/giveaway list\` to see ongoing giveaways, or \`/giveaway end\` to end one first.`,
        })
    }

    if (!giveaway.participants || giveaway.participants.length === 0) {
        return editReplyAction(interaction, {
            color: 'error',
            description:
                '❌  This giveaway had no participants — there is no one to reroll.',
        })
    }

    const {
        pickRandomWinners,
        buildEndedEmbed,
        fetchGiveawayMessage,
        editGiveawayMessage,
    } = require('./endGiveaway')
    const newWinners = pickRandomWinners(
        giveaway.participants,
        giveaway.winnerCount
    )

    // Scoped by guildId + ended so a reroll can only touch this server's giveaway.
    await Giveaway.updateOne(
        { _id: giveaway._id, guildId: interaction.guild.id, ended: true },
        { $set: { winners: newWinners } }
    )
    giveaway.winners = newWinners

    const { channel, message } = await fetchGiveawayMessage(
        interaction.client,
        giveaway
    )
    if (message) {
        const { containers } = buildEndedEmbed(giveaway, newWinners)
        await editGiveawayMessage(message, containers).catch((err) =>
            console.warn(
                '[rerollGiveaway] Could not edit giveaway message:',
                err.message
            )
        )
    }

    if (channel?.isTextBased?.() && newWinners.length > 0) {
        await channel
            .send({
                content: `🎲 Giveaway rerolled! New winner(s): ${newWinners.map((w) => `<@${w}>`).join(', ')} — you won **${giveaway.prize}**!`,
                allowedMentions: { users: newWinners },
            })
            .catch((err) =>
                console.warn(
                    '[rerollGiveaway] Could not post reroll announcement:',
                    err.message
                )
            )
    }

    const guildName = interaction.guild.name
    for (const winnerId of newWinners) {
        try {
            const user = await interaction.client.users.fetch(winnerId)
            await user.send({
                content: `🎲 You were rerolled as a winner of **${giveaway.prize}** in **${guildName}**! Contact a staff member to claim your prize.`,
            })
        } catch (err) {
            console.warn(
                `[rerollGiveaway] Could not DM winner ${winnerId}:`,
                err.message
            )
        }
    }

    return editReplyAction(interaction, {
        color: 'success',
        title: '🎲 Giveaway rerolled',
        fields: [
            { name: 'Prize', value: `**${giveaway.prize}**`, inline: true },
            {
                name: 'New winners',
                value: newWinners.map((w) => `<@${w}>`).join(', '),
            },
        ],
        footerText: `Message ID: ${giveaway.messageId}`,
    })
}

module.exports = rerollGiveaway
