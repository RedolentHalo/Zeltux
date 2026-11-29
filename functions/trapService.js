// functions/trapService.js
// Do-not-type trap: persistent warning message with live counters.
// MULTI-SERVER: every per-guild setting (trap channel id, action, purge window) lives in
// models/GuildSettings.js. refreshTrapMessage(client, guildId) targets one specific guild.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js')
const TrapStats = require('../models/TrapStats')
const InstallMessage = require('../models/InstallMessage')
const { getTrapSettings } = require('../utils/guildSettings')
const { buildContainer } = require('../utils/embeds')

const TRAP_KEY = 'trap'
const ACTION_VERBS = { mute: 'muted', kick: 'kicked', ban: 'banned' }
const STAT_BUTTONS = [
    ['caught', 'Caught'],
    ['muted', 'Muted'],
    ['kicked', 'Kicked'],
    ['banned', 'Banned'],
]

async function bumpTrapStat(guildId, key) {
    const bump = () =>
        TrapStats.updateOne(
            { guildId, key },
            { $inc: { count: 1 } },
            { upsert: true }
        )
    // Two first-ever bumps can race on the unique index; the loser's retry hits the existing doc.
    await bump().catch((err) =>
        err?.code === 11000 ? bump() : Promise.reject(err)
    )
}

async function getTrapStats(guildId) {
    const rows = await TrapStats.find({ guildId }).lean()
    const out = {}
    for (const r of rows) out[r.key] = r.count
    return out
}

async function resetTrapStats(guildId, key = null) {
    if (key && key !== 'all') {
        await TrapStats.updateOne({ guildId, key }, { $set: { count: 0 } })
    } else {
        await TrapStats.updateMany({ guildId }, { $set: { count: 0 } })
    }
}

function buildTrapPayload(guild, stats, action) {
    const verb = ACTION_VERBS[action]
    const { containers, flags } = buildContainer({
        color: 'warn',
        title: '⚠️ Do not post here',
        description: [
            verb
                ? `Any message in this channel gets you **${verb}** from **${guild.name}**.`
                : 'Any message in this channel is reported to staff.',
            '-# This channel exists to catch spam bots.',
        ].join('\n'),
    })

    // Add counter buttons if any
    const metrics = STAT_BUTTONS.filter(
        ([k]) => k === 'caught' || (stats[k] ?? 0) > 0
    )
    if (metrics.length) {
        const row = new ActionRowBuilder().addComponents(
            metrics.map(
                ([k, label]) =>
                    new ButtonBuilder()
                        .setCustomId(`trap_stat_${k}`)
                        .setLabel(`${label}: ${stats[k] ?? 0}`)
                        .setStyle(ButtonStyle.Primary)
                        .setDisabled(true) // display-only
            )
        )
        containers[0].addActionRowComponents(row)
    }

    return { components: containers, flags }
}

/**
 * Edit the stored trap warning message in place for ONE guild, or post a new one when missing.
 * @param {import('discord.js').Client} client
 * @param {string} guildId
 */
async function refreshTrapMessage(client, guildId) {
    const settings = await getTrapSettings(guildId)
    if (!settings?.channelId) return null

    const channel = await client.channels
        .fetch(settings.channelId)
        .catch(() => null)
    if (!channel?.isTextBased()) return null
    const guild = channel.guild
    if (!guild) return null

    const payload = buildTrapPayload(
        guild,
        await getTrapStats(guildId),
        settings.action ?? 'kick'
    )
    const stored = await InstallMessage.findOne({
        guildId,
        key: TRAP_KEY,
    }).lean()

    if (stored?.messageId) {
        const message = await channel.messages
            .fetch(stored.messageId)
            .catch(() => null)
        if (message && message.author.id === client.user.id) {
            await message
                .edit({ components: payload.components, flags: payload.flags })
                .catch(() => {})
            return message
        }
    }

    const sent = await channel.send({
        components: payload.components,
        flags: payload.flags,
    })
    await InstallMessage.findOneAndUpdate(
        { guildId, key: TRAP_KEY },
        { channelId: channel.id, messageId: sent.id, updatedAt: new Date() },
        { upsert: true }
    )
    return sent
}

module.exports = {
    bumpTrapStat,
    getTrapStats,
    resetTrapStats,
    refreshTrapMessage,
    buildTrapPayload,
    TRAP_KEY,
}
