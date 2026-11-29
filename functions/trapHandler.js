// functions/trapHandler.js
// Event hook for the do-not-type trap channel. MULTI-SERVER: per-guild settings read from
// models/GuildSettings.js via utils/guildSettings.js. Wired from events/client/messageCreate.js:
//   require('../functions/trapHandler').handleMessage(message, client)

const { PermissionFlagsBits } = require('discord.js')
const { getTrapSettings } = require('../utils/guildSettings')
const { bumpTrapStat, refreshTrapMessage } = require('./trapService')
const { createCase } = require('../utils/caseUtils')
const { buildContainer } = require('../utils/embeds')

const MUTE_MS = 24 * 60 * 60 * 1000
const RECENT_MS = 30_000
// `${guildId}:${userId}` -> timestamp; a spammer's burst is handled once, not once per message.
const recent = new Map()

// Staff and anyone holding these is never auto-punished by the trap.
const STAFF_PERMS = [
    PermissionFlagsBits.Administrator,
    PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ManageMessages,
    PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.BanMembers,
    PermissionFlagsBits.ModerateMembers,
]

/** Why the trap must not act on this member, or null when it may. */
function protectedReason(member, action) {
    if (!member) return 'not a member'
    if (member.user.bot) return 'bot'
    if (member.id === member.guild.ownerId) return 'server owner'
    if (member.permissions.any(STAFF_PERMS)) return 'staff'
    if (action === 'kick' && !member.kickable) return 'above my role'
    if (action === 'ban' && !member.bannable) return 'above my role'
    if (action === 'mute' && !member.moderatable) return 'above my role'
    return null
}

async function purgeRecentMessages(guild, userId, windowMs) {
    if (!windowMs || windowMs <= 0) return { deleted: 0, channels: 0 }
    const me = guild.members.me
    const windowStart = Date.now() - windowMs
    let deleted = 0
    let channelsTouched = 0
    for (const channel of guild.channels.cache.values()) {
        if (!channel.isTextBased() || channel.isThread()) continue
        if (
            !channel
                .permissionsFor(me)
                ?.has(['ViewChannel', 'ReadMessageHistory', 'ManageMessages'])
        )
            continue
        let cursor
        let channelDeleted = 0
        for (let page = 0; page < 15; page++) {
            const batch = await channel.messages
                .fetch({ limit: 100, ...(cursor ? { before: cursor } : {}) })
                .catch(() => null)
            if (!batch?.size) break
            const mine = batch.filter(
                (m) =>
                    m.author?.id === userId && m.createdTimestamp >= windowStart
            )
            if (mine.size) {
                const removed = await channel
                    .bulkDelete(mine, true)
                    .catch(() => null)
                if (removed) channelDeleted += removed.size
            }
            cursor = batch.last().id
            // Pages are newest-first: once a page ends before the window, older pages can't match.
            if (batch.size < 100 || batch.last().createdTimestamp < windowStart)
                break
        }
        if (channelDeleted) {
            deleted += channelDeleted
            channelsTouched++
        }
    }
    return { deleted, channels: channelsTouched }
}

async function handleMessage(message, client) {
    if (!message.guild || message.webhookId) return
    if (message.author.id === client.user.id) return
    const settings = await getTrapSettings(message.guild.id)
    if (!settings?.channelId || message.channelId !== settings.channelId) return

    const guild = message.guild
    const key = `${guild.id}:${message.author.id}`
    const now = Date.now()
    if (now - (recent.get(key) ?? 0) < RECENT_MS) return
    recent.set(key, now)
    for (const [k, t] of recent) if (now - t > RECENT_MS) recent.delete(k)

    const wanted = ['mute', 'kick', 'ban'].includes(settings.action)
        ? settings.action
        : 'alert'
    const purgeMinutes = settings.purgeMinutes ?? 30
    const member =
        message.member ??
        (await guild.members.fetch(message.author.id).catch(() => null))
    const skip = wanted === 'alert' ? null : protectedReason(member, wanted)
    const action = skip ? 'alert' : wanted

    const fields = [
        {
            name: 'Author',
            value: `<@${message.author.id}> · \`${message.author.id}\``,
            inline: true,
        },
        { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
    ]
    if (skip && !message.author.bot)
        fields.push({
            name: 'Action',
            value: `Skipped (${skip})`,
            inline: true,
        })
    const preview = message.content
        ? `> ${message.content.slice(0, 500).replace(/\n/g, '\n> ')}`
        : '*(no text content)*'

    let done = null // the stat key to bump when the action actually happened
    if (action !== 'alert') {
        const reason = 'Posted in the do-not-type channel'
        try {
            if (action === 'kick') {
                await member.kick(reason)
                const purge = await purgeRecentMessages(
                    guild,
                    member.id,
                    purgeMinutes * 60 * 1000
                ).catch(() => null)
                if (purge?.deleted) {
                    fields.push({
                        name: 'Cleanup',
                        value: `**${purge.deleted}** message(s) from the last ${purgeMinutes} min in ${purge.channels} channel(s)`,
                    })
                }
                done = 'kicked'
            } else if (action === 'ban') {
                await guild.bans.create(member.id, { reason })
                done = 'banned'
            } else if (action === 'mute') {
                await member.timeout(MUTE_MS, reason)
                done = 'muted'
            }
            const caseRow = await createCase({
                guildId: guild.id,
                userId: member.id,
                moderatorId: client.user.id,
                type: action,
                reason,
                durationMs: action === 'mute' ? MUTE_MS : null,
            }).catch(() => null)
            fields.push({
                name: 'Action',
                value: `**${done}**${caseRow ? ` · case #${caseRow.caseNumber}` : ''}`,
                inline: true,
            })
        } catch (err) {
            console.error('[trap] Automatic action failed:', err.message)
            fields.push({
                name: 'Action',
                value: `Failed: ${err.message}`,
                inline: true,
            })
        }
    }

    // Audit to the bot's global logsChannelId (per-deployment, not per-guild).
    try {
        const { logsChannelId } = require('../config.json')
        const logChannel = logsChannelId
            ? guild.channels.cache.get(logsChannelId)
            : null
        if (logChannel?.isTextBased()) {
            const { containers, flags } = buildContainer({
                color: 'error',
                title: '🪤 Trap triggered',
                description: `${preview}\n[Jump to message](${message.url})`,
                fields,
            })
            // Never re-broadcast pings the offender put in their message.
            await logChannel
                .send({
                    components: containers,
                    flags,
                    allowedMentions: { parse: [] },
                })
                .catch(() => {})
        }
    } catch {}

    await bumpTrapStat(guild.id, 'caught')
    if (done) await bumpTrapStat(guild.id, done)
    await refreshTrapMessage(client, guild.id).catch(() => {})
}

module.exports = { handleMessage, protectedReason }
