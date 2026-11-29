// functions/moderationScheduler.js
// Persistent scheduler for time-based moderation actions (temporary bans).
//
// WHY THIS EXISTS: temporary bans used to rely on a single in-memory
// setTimeout in commands/🔨 Moderation/ban.js. If the bot restarted (deploy,
// crash, update) during a long temp-ban, the ban stayed in place forever with
// no scheduled unban. Now every temp-ban stores `expiresAt` on its Case
// document, and this module:
//
//   1. sweeps expired temp-bans on client ready and unbans + marks the case
//      "expired" (survives restarts),
//   2. arms in-process timers for upcoming expirations (sub-minute accuracy
//      for bans that fit inside Node's ~24.8 day timer cap),
//   3. re-sweeps every 10 minutes so bans LONGER than the timer cap (or
//      timers lost to a restart) are still lifted exactly when due.
//
// Manual unbans via /unban mark the matching Case records "removed", which
// stops this scheduler from touching them.

const { buildContainer } = require('../utils/embeds')
const { formatDuration } = require('../utils/durations')
const Case = require('../models/Case')
const ServerLog = require('../models/serverlogs')

// Node timers accept at most 2^31 - 1 milliseconds (~24.8 days).
const MAX_TIMEOUT_MS = 2 ** 31 - 1
const SWEEP_INTERVAL_MS = 10 * 60 * 1000

// Case ids that currently have a live in-process timer.
const scheduled = new Set()

/**
 * Lift one expired temporary ban and mark its Case record as expired.
 * Idempotent: the case is claimed atomically BEFORE unbanning, so a stale
 * timer for a case that /unban (or a newer ban) already closed does nothing.
 * @param {import('discord.js').Client} client
 * @param {object} caseDoc lean Case document (type 'ban')
 */
async function expireCase(client, caseDoc) {
    const caseId = String(caseDoc._id)
    scheduled.delete(caseId)
    const guild = client.guilds.cache.get(caseDoc.guildId) ?? null

    // Guild outage: leave the case active, the next sweep retries.
    if (guild && !guild.available) return

    const claimed = await Case.findOneAndUpdate(
        { _id: caseDoc._id, guildId: caseDoc.guildId, status: 'active' },
        { $set: { status: 'expired', updatedAt: new Date() } }
    ).lean()
    // Already removed/expired, or the bot left the guild (claimed but nothing to unban).
    if (!claimed || !guild) return

    try {
        await guild.members.unban(
            caseDoc.userId,
            `Temporary ban expired (case #${caseDoc.caseNumber})`
        )
    } catch (error) {
        // 10026 Unknown Ban = already unbanned manually.
        if (error?.code !== 10026) {
            console.error(
                `[modScheduler] Failed to unban case #${caseDoc.caseNumber} in ${caseDoc.guildId}:`,
                error?.message ?? error
            )
        }
        return
    }

    await sendSchedulerLog(guild, caseDoc).catch(() => {})
}

/**
 * Post an "auto unban" entry to the guild's server-log channel when member
 * events logging is enabled for that guild.
 */
async function sendSchedulerLog(guild, caseDoc) {
    const logSettings = await ServerLog.findOne({ guildId: guild.id }).lean()
    if (!logSettings?.logChannel || !logSettings.categories?.memberEvents)
        return

    const logChannel = guild.channels.cache.get(logSettings.logChannel)
    if (!logChannel?.isTextBased?.()) return

    const { containers, flags } = buildContainer({
        color: 'neutral',
        title: '⏰ Temporary ban expired',
        description: `<@${caseDoc.userId}> (\`${caseDoc.userId}\`) was automatically unbanned.`,
        fields: [
            { name: 'Case', value: `**#${caseDoc.caseNumber}**`, inline: true },
            {
                name: 'Original duration',
                value: formatDuration(caseDoc.durationMs),
                inline: true,
            },
        ],
    })
    await logChannel.send({ components: containers, flags })
}

/**
 * Arm an in-process timer for an upcoming temp-ban expiry.
 * Durations longer than Node's timer cap are skipped here on purpose — the
 * periodic sweep in startModerationScheduler() picks them up instead.
 * @returns {NodeJS.Timeout|null}
 */
function scheduleCaseExpiry(client, caseDoc) {
    if (
        !caseDoc?.expiresAt ||
        caseDoc.status === 'expired' ||
        caseDoc.status === 'removed'
    ) {
        return null
    }

    const caseId = String(caseDoc._id)
    if (scheduled.has(caseId)) return null

    const delay = new Date(caseDoc.expiresAt).getTime() - Date.now()
    if (delay > MAX_TIMEOUT_MS) return null // handled by the sweep
    if (delay < 0) {
        // Already due — expire immediately.
        scheduled.add(caseId)
        setImmediate(() => {
            scheduled.delete(caseId)
            expireCase(client, caseDoc).catch((err) =>
                console.error(
                    '[modScheduler] Immediate expiry failed:',
                    err?.message ?? err
                )
            )
        })
        return null
    }

    scheduled.add(caseId)
    const timer = setTimeout(() => {
        scheduled.delete(caseId)
        expireCase(client, caseDoc).catch((err) =>
            console.error(
                '[modScheduler] Scheduled expiry failed:',
                err?.message ?? err
            )
        )
    }, delay)
    timer.unref?.()
    return timer
}

/**
 * Sweep once: expire everything that is due, arm timers for what is upcoming.
 */
async function sweepExpiredTempbans(client) {
    const now = new Date()

    // Timeouts are lifted by Discord itself; only flip their case status.
    await Case.updateMany(
        { type: 'mute', status: 'active', expiresAt: { $ne: null, $lt: now } },
        { $set: { status: 'expired', updatedAt: now } }
    )

    // hidden cases still expire: hiding a record must not turn a temp ban permanent.
    const due = await Case.find({
        type: 'ban',
        status: 'active',
        expiresAt: { $ne: null, $lt: now },
    }).lean()

    for (const caseDoc of due) {
        await expireCase(client, caseDoc).catch((err) =>
            console.error(
                '[modScheduler] Sweep expiry failed:',
                err?.message ?? err
            )
        )
    }

    const upcoming = await Case.find({
        type: 'ban',
        status: 'active',
        expiresAt: { $ne: null, $gt: now },
    }).lean()

    for (const caseDoc of upcoming) {
        scheduleCaseExpiry(client, caseDoc)
    }

    return { expiredNow: due.length, upcoming: upcoming.length }
}

/**
 * Start the scheduler: immediate sweep + periodic re-sweep. Called once from
 * events/client/ready.js.
 */
function startModerationScheduler(client) {
    sweepExpiredTempbans(client)
        .then(({ expiredNow, upcoming }) => {
            if (expiredNow > 0) {
                console.log(
                    `[modScheduler] Lifted ${expiredNow} expired temp-ban(s) missed while offline.`
                )
            }
            console.log(
                `[modScheduler] Watching ${upcoming} active temp-ban(s).`
            )
        })
        .catch((err) =>
            console.error(
                '[modScheduler] Initial sweep failed:',
                err?.message ?? err
            )
        )

    const interval = setInterval(() => {
        sweepExpiredTempbans(client).catch((err) =>
            console.error('[modScheduler] Sweep failed:', err?.message ?? err)
        )
    }, SWEEP_INTERVAL_MS)
    interval.unref?.()
    return interval
}

module.exports = {
    startModerationScheduler,
    scheduleCaseExpiry,
    sweepExpiredTempbans,
    expireCase,
    MAX_TIMEOUT_MS,
    SWEEP_INTERVAL_MS,
}
