// interactions/worldWar.js
// Handles enlistment on WorldWar join buttons (customId `worldwar-join-<n>`).
// Moved out of events/WorldWar.js into the shared interaction router.

const WorldWar = require('../models/WorldWar')
const { replyError, replySuccess } = require('../utils/embeds')
const { getWar, buildSetupMessage } = require('../commands/🎈 Fun/WorldWar')

const ID = 'worldWar'
const PREFIX = 'worldwar-join-'

module.exports = handler
module.exports.ID = ID

async function handler(interaction) {
    if (!interaction.isButton()) return false
    const customId = interaction.customId
    if (!customId || !customId.startsWith(PREFIX)) return false

    const warNumber = parseInt(customId.slice(PREFIX.length), 10)
    if (!Number.isFinite(warNumber)) return false

    const userId = interaction.user.id
    const war = getWar(warNumber)

    // No in-memory state: the war ended, or the bot restarted before it started.
    if (!war) {
        const stale = await WorldWar.findOneAndUpdate(
            { warNumber, status: 'active' },
            { status: 'canceled', endedAt: Date.now() },
            { new: true }
        )
        if (stale) {
            await interaction
                .update(
                    buildSetupMessage(
                        stale,
                        'Expired — run `/worldwar setup` again'
                    )
                )
                .catch(() => {})
        }
        await replyError(
            interaction,
            'This war is no longer accepting recruits.'
        )
        return true
    }
    if (war.running) {
        await replyError(
            interaction,
            'This war has already begun — no more recruits.'
        )
        return true
    }

    // Atomic join: only adds when not enlisted yet and below the cap (no lost updates / overfill).
    const game = await WorldWar.findOneAndUpdate(
        {
            warNumber,
            status: 'active',
            participants: { $ne: userId },
            $expr: { $lt: [{ $size: '$participants' }, '$maxParticipants'] },
        },
        { $addToSet: { participants: userId } },
        { new: true }
    )

    if (!game) {
        const current = await WorldWar.findOne({ warNumber, status: 'active' })
        await replyError(
            interaction,
            !current
                ? 'No active WorldWar game found.'
                : current.participants.includes(userId)
                  ? 'You are already enlisted in this war.'
                  : 'The battlefield is full — maximum warriors enlisted.'
        )
        return true
    }

    // Refresh the banner's count, then confirm privately.
    try {
        await interaction.update(buildSetupMessage(game))
    } catch (err) {
        console.error(
            '[worldWar] Failed to update participant count:',
            err.message
        )
    }
    await replySuccess(
        interaction,
        `You joined World War **#${warNumber}**! (**${game.participants.length}/${game.maxParticipants}** enlisted)`
    )
    return true
}
