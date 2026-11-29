// functions/statusRotation.js
// Rotates the bot's presence through the statuses configured in config.json.
//
// CRASH FIX: discord.js v14's client.user.setPresence() is synchronous and
// returns undefined — chaining .catch() on it throws
// "TypeError: client.user.setPresence(...).catch is not a function" and used
// to kill the process through the uncaughtException handler. All failures are
// now contained in try/catch: a broken status entry can never crash the bot.

const { ActivityType } = require('discord.js')
const config = require('../config.json')

const INTERVAL_MS = 30_000

function updateStatus(client) {
    const statuses = Array.isArray(config.statuses) ? config.statuses : []
    if (statuses.length === 0) {
        console.warn(
            '[statusRotation] No statuses configured — presence rotation disabled.'
        )
        return null
    }

    let currentIndex = 0

    const apply = () => {
        try {
            if (!client?.user) return

            const status = statuses[currentIndex]
            if (status?.state) {
                const state = String(status.state)
                    .replace('{serverCount}', String(client.guilds.cache.size))
                    .replace(
                        '{userCount}',
                        String(
                            client.guilds.cache.reduce(
                                (acc, guild) => acc + (guild.memberCount || 0), // unavailable guilds: NaN otherwise
                                0
                            )
                        )
                    )

                const activity = { name: state }
                const type = ActivityType[status.type]
                if (type !== undefined) activity.type = type

                client.user.setPresence({
                    activities: [activity],
                    // Per-status override is supported; default is "online" so
                    // a rotating "Playing ..." presence does not show as idle.
                    status: status.status || 'online',
                })
            }
        } catch (error) {
            // Presence updates must never take the process down.
            console.error(
                '[statusRotation] Failed to update presence:',
                error.message
            )
        } finally {
            currentIndex = (currentIndex + 1) % statuses.length
        }
    }

    // Apply the first status immediately so the bot has a presence from boot
    // instead of only after the first interval tick.
    apply()
    return setInterval(apply, INTERVAL_MS)
}

module.exports = updateStatus
