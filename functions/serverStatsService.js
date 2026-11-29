// functions/serverStatsService.js
// MULTI-SERVER: iterates EVERY guild that has serverStats.textChannelId configured and
// refreshes each one. The 60-second auto-refresh loop calls refreshAllStats(client).

const { MessageFlags } = require('discord.js')
const InstallMessage = require('../models/InstallMessage')
const {
    listGuildsWithFeature,
    getServerStatsSettings,
    updateSettings,
} = require('../utils/guildSettings')
const { buildContainer } = require('../utils/embeds')

const STATS_KEY = 'server_stats'
const REFRESH_MS = 60_000
// Discord allows 2 channel renames per 10 minutes; one per 5 minutes never queues.
const RENAME_MS = 5 * 60_000
const UNKNOWN_CHANNEL = 10003

const lastRename = new Map() // guildId -> timestamp of the last voice-counter rename
const memberFetched = new Set() // guilds whose full member list was fetched once (events keep it fresh)

/** buildContainer options for the stats card. */
function buildStatsCard(guild) {
    const memberCount = guild.memberCount
    const online =
        guild.presences?.cache?.filter((p) => p.status !== 'offline').size ?? 0
    const bots = guild.members.cache.filter((m) => m.user.bot).size
    return {
        color: 'info',
        title: `📊 ${guild.name}`,
        thumbnailUrl: guild.iconURL({ size: 256 }) ?? undefined,
        fields: [
            { name: 'Members', value: `**${memberCount}**`, inline: true },
            {
                name: 'Humans',
                value: `**${memberCount - bots}**`,
                inline: true,
            },
            { name: 'Bots', value: `**${bots}**`, inline: true },
            { name: 'Online', value: `**${online}**`, inline: true },
            {
                name: 'Channels',
                value: `**${guild.channels.cache.size}**`,
                inline: true,
            },
            {
                name: 'Roles',
                value: `**${guild.roles.cache.size}**`,
                inline: true,
            },
            {
                name: 'Created',
                value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:R>`,
                inline: true,
            },
        ],
        footerText: `Updated <t:${Math.floor(Date.now() / 1000)}:R>`,
    }
}

async function ensureMembers(guild) {
    if (
        memberFetched.has(guild.id) ||
        guild.members.cache.size >= guild.memberCount
    )
        return
    memberFetched.add(guild.id)
    await guild.members.fetch().catch(() => memberFetched.delete(guild.id))
}

/**
 * Refresh the stats card for ONE guild.
 * @param {import('discord.js').Client} client
 * @param {string} guildId
 */
async function refreshStatsMessage(client, guildId) {
    const settings = await getServerStatsSettings(guildId)
    if (!settings?.textChannelId) return null
    let gone = false
    const channel = await client.channels
        .fetch(settings.textChannelId)
        .catch((err) => {
            gone = err?.code === UNKNOWN_CHANNEL
            return null
        })
    if (gone) {
        // Channel deleted: stop polling it every minute.
        await updateSettings(guildId, { 'serverStats.textChannelId': null })
        console.warn(
            `[serverStats] text channel deleted in ${guildId}, stats disabled`
        )
        return null
    }
    if (!channel?.isTextBased() || channel.guildId !== guildId) return null
    const guild = channel.guild

    await ensureMembers(guild)

    const { containers, flags } = buildContainer(buildStatsCard(guild))
    const payload = { components: containers, flags }
    const stored = await InstallMessage.findOne({
        guildId,
        key: STATS_KEY,
    }).lean()

    let message = stored?.messageId
        ? await channel.messages.fetch(stored.messageId).catch(() => null)
        : null
    if (
        message &&
        message.author.id === client.user.id &&
        message.flags.has(MessageFlags.IsComponentsV2)
    ) {
        await message.edit(payload).catch(() => {})
    } else {
        // Missing, or a legacy embed card that can't take the V2 flag in place: repost.
        if (message?.author.id === client.user.id)
            await message.delete().catch(() => {})
        message = await channel.send(payload)
        await InstallMessage.findOneAndUpdate(
            { guildId, key: STATS_KEY },
            {
                channelId: channel.id,
                messageId: message.id,
                updatedAt: new Date(),
            },
            { upsert: true }
        )
    }

    // Sync the member-count voice channel name, within Discord's rename limit.
    if (
        settings.voiceChannelId &&
        Date.now() - (lastRename.get(guildId) ?? 0) >= RENAME_MS
    ) {
        const voice = await guild.channels
            .fetch(settings.voiceChannelId)
            .catch(() => null)
        const target = `All Members: ${guild.memberCount}`
        if (voice?.isVoiceBased() && voice.name !== target) {
            lastRename.set(guildId, Date.now())
            // Not awaited: a rate-limited rename may sit in the REST queue and must not stall the loop.
            voice.setName(target, 'Member count sync').catch(() => {})
        }
    }
    return message
}

let running = false

/**
 * Refresh stats for EVERY guild that has serverStats.textChannelId configured.
 * @param {import('discord.js').Client} client
 */
async function refreshAllStats(client) {
    if (running) return // previous pass still in flight: skip instead of stacking
    running = true
    try {
        const configured = await listGuildsWithFeature(
            'serverStats.textChannelId'
        )
        await Promise.all(
            configured
                .filter(({ guildId }) => client.guilds.cache.has(guildId)) // only guilds this bot/shard is in
                .map(async ({ guildId }) => {
                    try {
                        await refreshStatsMessage(client, guildId)
                    } catch (err) {
                        console.error(
                            `[serverStats] Refresh failed for guild ${guildId}:`,
                            err.message
                        )
                    }
                })
        )
    } finally {
        running = false
    }
}

let loop = null

function startStatsLoop(client) {
    if (loop) return loop // ready can fire again on reconnect; never stack intervals
    refreshAllStats(client).catch((err) =>
        console.error('[serverStats] Initial refresh failed:', err.message)
    )
    loop = setInterval(() => {
        refreshAllStats(client).catch((err) =>
            console.error('[serverStats] Refresh failed:', err.message)
        )
    }, REFRESH_MS)
    return loop
}

module.exports = {
    buildStatsCard,
    refreshStatsMessage,
    refreshAllStats,
    startStatsLoop,
    STATS_KEY,
    REFRESH_MS,
    RENAME_MS,
}
