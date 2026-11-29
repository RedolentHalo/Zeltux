// functions/logChannel.js
// Shared plumbing for events/serverlogs/*: cached settings lookup, log channel
// resolution (with bot permission check), V2 send that never throws, and an
// audit-log executor lookup.
//
// WHY the cache: message edits and voice updates fire constantly; every one
// used to hit MongoDB. Settings are cached per guild for 60s and invalidated
// by /serverlogs whenever they change.

const { PermissionFlagsBits, MessageFlags } = require('discord.js')
const ServerLog = require('../models/serverlogs')
const { buildContainer } = require('../utils/embeds')

const TTL_MS = 60_000
const cache = new Map() // guildId -> { data, expiresAt }

async function getLogSettings(guildId) {
    const hit = cache.get(guildId)
    if (hit && hit.expiresAt > Date.now()) return hit.data
    let data
    try {
        data = await ServerLog.findOne({ guildId }).lean()
    } catch (err) {
        console.warn('[serverlogs] settings lookup failed:', err.message)
        return null // not cached: retry on the next event
    }
    cache.set(guildId, { data, expiresAt: Date.now() + TTL_MS })
    return data
}

function invalidateLogSettings(guildId) {
    cache.delete(guildId)
}

/** The guild's log channel when `category` is enabled and the bot can post there. */
async function getLogChannel(guild, category) {
    if (!guild?.id) return null
    const settings = await getLogSettings(guild.id)
    if (!settings?.logChannel || !settings.categories?.[category]) return null
    const channel = guild.channels.cache.get(settings.logChannel)
    const me = guild.members.me
    if (!channel?.isTextBased?.() || !me) return null
    const perms = channel.permissionsFor(me)
    if (
        !perms?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
        ])
    )
        return null
    return channel
}

/** Send a buildContainer() log entry. Never throws; never pings anyone. */
async function sendLog(channel, opts) {
    if (!channel) return
    try {
        const { containers } = buildContainer(opts)
        await channel.send({
            components: containers,
            flags: MessageFlags.IsComponentsV2,
            // V2 text displays DO ping, unlike embeds — logs must stay silent.
            allowedMentions: { parse: [] },
        })
    } catch (err) {
        console.warn('[serverlogs] send failed:', err.message)
    }
}

/** Recent audit-log entry for `targetId` (null without ViewAuditLog or no match). */
async function findAuditEntry(guild, type, targetId) {
    if (!guild?.members.me?.permissions.has(PermissionFlagsBits.ViewAuditLog))
        return null
    const logs = await guild
        .fetchAuditLogs({ type, limit: 5 })
        .catch(() => null)
    return (
        logs?.entries.find(
            (e) =>
                e.targetId === targetId &&
                Date.now() - e.createdTimestamp < 30_000
        ) ?? null
    )
}

/** "`<@id>` (`id`)" — user line for log entries. */
const userLine = (user) => (user ? `<@${user.id}> \`${user.id}\`` : 'Unknown')

/** Trim + escape-free snippet for message content fields. */
const snippet = (text, max = 1000) => {
    const s = String(text ?? '').trim()
    if (!s) return '*No text content*'
    return s.length > max ? `${s.slice(0, max - 1)}…` : s
}

module.exports = {
    getLogSettings,
    invalidateLogSettings,
    getLogChannel,
    sendLog,
    findAuditEntry,
    userLine,
    snippet,
}
