const { Events, MessageFlags, PermissionFlagsBits } = require('discord.js')
const leveling = require('../utils/leveling')
const { buildContainer } = require('../utils/embeds')

// events/levelUp.js — XP awarding with real anti-spam.
//
// The old version only had a flat 3-second cooldown keyed by USER ID alone,
// so a member could farm XP by typing "a" every 3 seconds — and the key
// not being per-guild even leaked the cooldown across servers. Now every
// gate below is per guild:user:
//
//   1. content      — messages shorter than xpMinLength (default 5) and
//                     messages that are only an attachment/embed earn
//                     nothing; "/" and "!" command-like messages earn
//                     nothing (slash commands never reach here at all).
//   2. duplicates   — repeating one of the last 5 messages (compared
//                     case/space-insensitively) earns nothing.
//   3. cooldown     — xpCooldownSeconds (default 60) between AWARDS, so
//                     the cadence of farming equals the cooldown itself.
//   4. hourly cap   — at most xpHourlyCap (default 45) XP-awarding
//                     messages per rolling hour; 0 disables the cap.
//
// All four numbers are per-guild settings (/leveladmin antispam) and every
// check is order-cheap: cheap content checks run before any DB write.
//
// Memory: all anti-spam state lives in one Map, swept every 10 minutes of
// entries idle for 2+ hours — the old maps were never cleaned at all.

const XP_STATE = new Map() // `${guildId}:${userId}` -> { lastAwardAt, window[], history[] }
const NOTIFY_COOLDOWNS = new Map() // `${guildId}:${userId}` -> timestamp

const SWEEP_EVERY_MS = 10 * 60 * 1000
const STALE_AFTER_MS = 2 * 60 * 60 * 1000
let lastSweep = Date.now()

function sweepXpState() {
    const now = Date.now()
    if (now - lastSweep < SWEEP_EVERY_MS) return
    lastSweep = now
    for (const [key, entry] of XP_STATE) {
        const lastActivity = Math.max(
            entry.lastAwardAt ?? 0,
            ...(entry.window ?? [0])
        )
        if (now - lastActivity > STALE_AFTER_MS) XP_STATE.delete(key)
    }
    for (const [key, ts] of NOTIFY_COOLDOWNS) {
        if (now - ts > STALE_AFTER_MS) NOTIFY_COOLDOWNS.delete(key)
    }
}

/** Case/space-insensitive comparison key for duplicate detection. */
const normalizeContent = (content) =>
    String(content ?? '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()

/** The XP gate: returns true when this message may earn XP. */
function passesAntiSpam(content, cfg, state, now) {
    // 1. Content quality — attachments/embeds with no (or tiny) text, and
    //    command-like prefixes, earn nothing.
    const text = String(content ?? '')
    if (text.length < Math.max(0, cfg.minLength)) return false
    if (text.startsWith('/') || text.startsWith('!')) return false

    // 2. Duplicate of a recent message.
    if (cfg.noDuplicates) {
        const norm = normalizeContent(text)
        if ((state.history ?? []).includes(norm)) return false
    }

    // 3. Cooldown since the last AWARD (not since the last message).
    if (now - (state.lastAwardAt ?? 0) < cfg.cooldownMs) return false

    // 4. Rolling-hourly cap on awards.
    if (cfg.hourlyCap > 0) {
        const window = (state.window ?? []).filter((ts) => now - ts < 3600_000)
        if (window.length >= cfg.hourlyCap) return false
    }

    return true
}

function recordAward(content, cfg, state, now) {
    state.lastAwardAt = now
    if (cfg.hourlyCap > 0) {
        state.window = (state.window ?? []).filter((ts) => now - ts < 3600_000)
        state.window.push(now)
    }
    if (cfg.noDuplicates) {
        const norm = normalizeContent(content)
        state.history = [...(state.history ?? []), norm].slice(-5)
    }
}

module.exports = {
    name: Events.MessageCreate,

    async execute(message) {
        if (message.author.bot || !message.guild || message.system) return

        try {
            // Cached + created-on-first-use (guilds without a settings row used
            // to have leveling silently disabled).
            const guildData = await leveling.getLevelSettings(message.guild.id)
            if (!guildData.levelingEnabled) return

            const cfg = {
                cooldownMs:
                    Math.max(3, guildData.xpCooldownSeconds ?? 60) * 1000,
                minLength: guildData.xpMinLength ?? 5,
                hourlyCap: guildData.xpHourlyCap ?? 45,
                noDuplicates: guildData.xpNoDuplicates ?? true,
            }

            const key = `${message.guild.id}:${message.author.id}`
            const now = Date.now()
            const state = XP_STATE.get(key) ?? {}

            if (!passesAntiSpam(message.content, cfg, state, now)) return
            recordAward(message.content, cfg, state, now)
            XP_STATE.set(key, state)
            sweepXpState()

            const result = await leveling.addXp(
                message.guild.id,
                message.author.id,
                leveling.rollXp(guildData),
                guildData
            )
            if (!result.leveledUp) return

            const member =
                message.member ??
                (await message.guild.members
                    .fetch(message.author.id)
                    .catch(() => null))
            const newRoles = member
                ? await leveling.syncLevelRoles(member, result.level)
                : []

            const last = NOTIFY_COOLDOWNS.get(key) ?? 0
            if (now - last > 5000) {
                NOTIFY_COOLDOWNS.set(key, now)
                await announceLevelUp(
                    message,
                    result.level,
                    guildData,
                    newRoles
                )
            }
        } catch (error) {
            console.error('[leveling] XP award failed:', error.message)
        }
    },
}

/** Level-up card in the configured channel (falls back to the message's channel). */
async function announceLevelUp(message, level, guildData, newRoles) {
    const me = message.guild.members.me
    const canSend = (ch) =>
        ch?.isTextBased?.() &&
        ch
            .permissionsFor(me)
            ?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
            ])
    const configured = guildData.levelUpChannelId
        ? message.guild.channels.cache.get(guildData.levelUpChannelId)
        : null
    const channel = canSend(configured)
        ? configured
        : canSend(message.channel)
          ? message.channel
          : null
    if (!channel) return

    const lines = [
        `${message.author} reached **Level ${level}**!`,
        `-# Next level in **${leveling.xpForLevel(level, guildData).toLocaleString('en-US')} XP**`,
    ]
    if (newRoles.length)
        lines.push(
            `🏅 Unlocked ${newRoles.map((r) => `<@&${r.id}>`).join(' ')}`
        )

    const { containers } = buildContainer({
        color: 'level',
        title: '🎉 Level up!',
        description: lines.join('\n'),
        thumbnailUrl: message.author.displayAvatarURL({ size: 128 }),
    })
    await channel
        .send({
            components: containers,
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { users: [message.author.id], roles: [] },
        })
        .catch((err) =>
            console.error('[leveling] level-up message failed:', err.message)
        )
}

// Test hook: reset in-memory state between unit tests.
module.exports.__resetState = () => {
    XP_STATE.clear()
    NOTIFY_COOLDOWNS.clear()
    lastSweep = Date.now()
}
