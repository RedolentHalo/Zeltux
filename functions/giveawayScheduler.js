// functions/giveawayScheduler.js
//
// Restores all ongoing giveaways on bot ready and schedules their end via
// setTimeout. Each scheduled end lives in an in-memory Map keyed by messageId
// so endGiveaway / cancelGiveaway can clear the timer when a giveaway ends early.
//
// Exported as a callable function (the existing ready.js calls it directly):
//   const startGiveawayScheduler = require('.../giveawayScheduler')
//   startGiveawayScheduler(client)
//
// Extra helpers attached as properties:
//   startGiveawayScheduler.scheduleGiveawayEnd(client, giveaway)
//   startGiveawayScheduler.clearGiveawayTimeout(messageId)
//   startGiveawayScheduler.endGiveawayById(client, messageId, guildId)

const Giveaway = require('../models/Giveaway')

// messageId -> NodeJS.Timeout
const scheduledTimeouts = new Map()

/**
 * Clear a pending end-timeout for a giveaway (used when ending early / cancelling).
 * @param {string} messageId
 */
function clearGiveawayTimeout(messageId) {
    const timeout = scheduledTimeouts.get(messageId)
    if (timeout) {
        clearTimeout(timeout)
        scheduledTimeouts.delete(messageId)
        return true
    }
    return false
}

// setTimeout overflows above ~24.8 days (it then fires after 1ms).
const MAX_TIMEOUT = 2 ** 31 - 1
const DB_RETRY_MS = 60_000

/**
 * Schedule the end of a single giveaway (one timer per messageId).
 *   - End time passed  -> end on the next tick.
 *   - Beyond MAX_TIMEOUT -> only a re-check timer; the real end is scheduled
 *     once it is within range (the old code ALSO armed the end timer with the
 *     clamped delay, ending 25+ day giveaways ~24.8 days in).
 *
 * @param {import('discord.js').Client} client
 * @param {object} giveaway - Giveaway document
 */
function scheduleGiveawayEnd(client, giveaway) {
    if (!giveaway || !giveaway.messageId || giveaway.ended) return
    const { messageId, _id: id } = giveaway

    clearGiveawayTimeout(messageId)

    const delay = new Date(giveaway.endTime).getTime() - Date.now()

    const arm = (fn, ms) => {
        const timer = setTimeout(fn, ms)
        timer.unref?.()
        scheduledTimeouts.set(messageId, timer)
    }

    const fireEnd = async () => {
        scheduledTimeouts.delete(messageId)
        // Re-fetch: participants changed in MongoDB since this was scheduled.
        let fresh
        try {
            fresh = await Giveaway.findById(id)
        } catch (err) {
            console.error(
                '[giveawayScheduler] lookup failed, retrying in 60s:',
                err.message
            )
            arm(fireEnd, DB_RETRY_MS)
            return
        }
        if (!fresh || fresh.ended) return
        // Lazy require avoids a circular dependency at load time.
        const { endGiveawayCore } = require('./endGiveaway')
        await endGiveawayCore(client, fresh).catch((err) =>
            console.error(
                '[giveawayScheduler] endGiveawayCore failed for',
                messageId,
                ':',
                err
            )
        )
    }

    if (delay <= 0) {
        setImmediate(fireEnd)
        return
    }

    if (delay > MAX_TIMEOUT) {
        arm(async () => {
            scheduledTimeouts.delete(messageId)
            const fresh = await Giveaway.findById(id).catch(() => null)
            if (fresh && !fresh.ended && fresh.ongoing)
                scheduleGiveawayEnd(client, fresh)
        }, MAX_TIMEOUT)
        return
    }

    arm(fireEnd, delay)
}

/**
 * End a giveaway by messageId within one guild (message IDs alone must never
 * let one server end another's giveaway). Idempotent.
 *
 * @param {import('discord.js').Client} client
 * @param {string} messageId
 * @param {string} guildId
 * @returns {Promise<boolean>} true if a giveaway was ended
 */
async function endGiveawayById(client, messageId, guildId) {
    if (!guildId) return false
    const giveaway = await Giveaway.findOne({ messageId, guildId })
    if (!giveaway || giveaway.ended) return false
    const { endGiveawayCore } = require('./endGiveaway')
    return endGiveawayCore(client, giveaway)
}

/**
 * Restore all ongoing giveaways on bot ready. For each, schedule its end (or
 * end immediately if the end time has already passed).
 *
 * @param {import('discord.js').Client} client
 */
async function startGiveawayScheduler(client) {
    try {
        const ongoing = await Giveaway.find({
            ended: false,
            ongoing: true,
        })
        let restored = 0
        for (const giveaway of ongoing) {
            // Skip ones that are somehow missing a messageId
            if (!giveaway.messageId || giveaway.messageId === '__pending__') {
                giveaway.ended = true
                giveaway.ongoing = false
                await giveaway.save().catch(() => {})
                continue
            }
            scheduleGiveawayEnd(client, giveaway)
            restored++
        }
        const msg = `✅ Restored ${restored} ongoing giveaway(s) and scheduled their end timers.`
        if (global.styles && global.styles.successColor) {
            console.log(global.styles.successColor(msg))
        } else {
            console.log(msg)
        }
    } catch (err) {
        console.error('[giveawayScheduler] Failed to restore giveaways:', err)
    }
}

// Attach helpers so callers can do `require('.../giveawayScheduler').scheduleGiveawayEnd`
// while preserving the existing `startGiveawayScheduler(client)` call site in ready.js.
startGiveawayScheduler.scheduleGiveawayEnd = scheduleGiveawayEnd
startGiveawayScheduler.clearGiveawayTimeout = clearGiveawayTimeout
startGiveawayScheduler.endGiveawayById = endGiveawayById

module.exports = startGiveawayScheduler
