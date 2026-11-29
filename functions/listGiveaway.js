// functions/listGiveaways.js
//
// Lists all active (ongoing, not ended) giveaways in the current guild.
// Uses the Components V2 embeds helper (buildContainer / replyAction) for the
// reply since this is an ephemeral admin listing that doesn't need editing.
//
// Command entry point for `/giveaway list`.
//
// Also exports a pure helper `listActiveGiveaways(guildId)` for programmatic use.

const Giveaway = require('../models/Giveaway')
const { replyAction, replyInfo, editReplyAction } = require('../utils/embeds')

/**
 * Return all active giveaways for a guild (sorted by endTime ascending).
 *
 * @param {string} guildId
 * @returns {Promise<object[]>}
 */
async function listActiveGiveaways(guildId) {
    return Giveaway.find({
        guildId,
        ended: false,
        ongoing: true,
    }).sort({ endTime: 1 })
}

/**
 * @param {import('discord.js').ChatInputCommandInteraction} interaction
 */
async function listGiveaways(interaction) {
    // --- Defer here — the DB query can take time and the interaction would
    //     otherwise expire (Discord interactions time out after 3 seconds) ---
    await interaction.deferReply({ ephemeral: true })

    const giveaways = await listActiveGiveaways(interaction.guild.id)

    if (!giveaways || giveaways.length === 0) {
        return editReplyAction(interaction, {
            color: 'info',
            title: '🎁 Active Giveaways',
            description: 'There are no active giveaways in this server.',
        })
    }

    const fields = giveaways.map((g, idx) => {
        const endSeconds = Math.floor(new Date(g.endTime).getTime() / 1000)
        const roleLine = g.requiredRoleId
            ? `\n> Required role: <@&${g.requiredRoleId}>`
            : ''
        return {
            name: `${idx + 1}. ${g.prize}`,
            value: `**Winners:** ${g.winnerCount}\n**Participants:** ${g.participants?.length ?? 0}\n**Ends:** <t:${endSeconds}:R> (<t:${endSeconds}:f>)\n**Hosted by:** <@${g.hostedBy}>\n**Message ID:** \`${g.messageId}\`${roleLine}`,
        }
    })

    return editReplyAction(interaction, {
        color: 'info',
        title: `🎁 Active Giveaways (${giveaways.length})`,
        description: `There ${giveaways.length === 1 ? 'is' : 'are'} **${giveaways.length}** active giveaway${giveaways.length === 1 ? '' : 's'} in this server. Use \`/giveaway end <message_id>\` to end one early or \`/giveaway cancel <message_id>\` to cancel.`,
        fields,
    })
}

module.exports = listGiveaways
module.exports.listActiveGiveaways = listActiveGiveaways
