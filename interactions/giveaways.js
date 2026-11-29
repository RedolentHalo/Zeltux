// interactions/giveaways.js
// Handles clicks on the "Join Giveaway" button (customId `giveaway_join_<messageId>`).
//
// Moved out of events/giveawayButton.js into the shared interaction router.
// The legacy `join_giveaway` handler that used to live in
// events/client/interactionCreate.js was dead code (no button with that id
// was ever created) and has been removed.

const Giveaway = require('../models/Giveaway')
const {
    buildGiveawayPayload,
    buildJoinButton,
} = require('../functions/startGiveaway')
const { editGiveawayMessage } = require('../functions/endGiveaway')
const { replyError, replyInfo } = require('../utils/embeds')

const ID = 'giveaways'
const PREFIX = 'giveaway_join_'

module.exports = handler
module.exports.ID = ID

async function handler(interaction) {
    if (!interaction.isButton()) return false
    if (!interaction.customId || !interaction.customId.startsWith(PREFIX)) {
        return false
    }

    const messageId = interaction.customId.slice(PREFIX.length)
    if (!interaction.inGuild() || !/^\d{17,20}$/.test(messageId)) {
        await replyError(
            interaction,
            'This giveaway has ended, been cancelled, or no longer exists.'
        )
        return true
    }

    const giveaway = await Giveaway.findOne(
        {
            messageId,
            guildId: interaction.guildId,
            ongoing: true,
            ended: false,
        },
        { requiredRoleId: 1, participants: 1 }
    ).lean()

    if (!giveaway) {
        await replyError(
            interaction,
            'This giveaway has ended, been cancelled, or no longer exists.'
        )
        return true
    }

    const roles = interaction.member?.roles
    const hasRole = (id) =>
        roles?.cache
            ? roles.cache.has(id)
            : Array.isArray(roles) && roles.includes(id)
    if (giveaway.requiredRoleId && !hasRole(giveaway.requiredRoleId)) {
        await replyError(
            interaction,
            `You need the <@&${giveaway.requiredRoleId}> role to join this giveaway.`
        )
        return true
    }

    // Atomic toggle: concurrent clicks used to read-modify-save the whole
    // participants array and silently drop each other's entries.
    const userId = interaction.user.id
    const joined = !(giveaway.participants ?? []).includes(userId)
    let updated
    try {
        updated = await Giveaway.findOneAndUpdate(
            { _id: giveaway._id, ended: false },
            joined
                ? { $addToSet: { participants: userId } }
                : { $pull: { participants: userId } },
            { new: true }
        ).lean()
    } catch (err) {
        console.error('[giveaways] Failed to save participant toggle:', err)
        await replyError(
            interaction,
            'Something went wrong while updating your entry. Please try again.'
        )
        return true
    }
    if (!updated) {
        await replyError(interaction, 'This giveaway just ended.')
        return true
    }

    // Answer first (3s window) — the message edit below can sit in the
    // channel's rate-limit queue on busy giveaways.
    await replyInfo(
        interaction,
        joined
            ? `🎉 You joined the giveaway for **${updated.prize}**! Click again to leave.`
            : `👋 You left the giveaway for **${updated.prize}**. Click again to rejoin.`
    )

    try {
        const { containers } = buildGiveawayPayload(updated)
        containers[0].addActionRowComponents(
            buildJoinButton(updated.messageId, updated.participants.length)
        )
        await editGiveawayMessage(interaction.message, containers)
    } catch (err) {
        console.warn(
            '[giveaways] Could not edit giveaway message:',
            err.message
        )
    }
    return true
}
