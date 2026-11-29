const { PermissionFlagsBits } = require('discord.js')
const ServerStatus = require('../models/ServerStatus')
const { buildContainer } = require('../utils/embeds')
const {
    fetchStatus,
    buildStatusPayload,
} = require('../commands/🟩 Minecraft/serverStatus')

const UPDATE_INTERVAL_MS = 3 * 60 * 1000 // 3 minutes
const NEEDED_PERMS = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.AttachFiles,
]

let started = false

module.exports = async (client) => {
    // ready can fire again after a full reconnect: never stack a second interval.
    if (started) return
    started = true

    let running = false
    const tick = async () => {
        // A slow cycle (many servers, hung hosts) must not overlap the next one.
        if (running) return
        running = true
        try {
            await updateAll(client)
        } catch (error) {
            console.error(
                '[serverStatusUpdater] cycle failed:',
                error?.message ?? error
            )
        } finally {
            running = false
        }
    }

    setInterval(tick, UPDATE_INTERVAL_MS)
    await tick()
}

async function updateAll(client) {
    // Only trackers for guilds this shard/bot is actually in.
    const servers = await ServerStatus.find({
        guildId: { $in: [...client.guilds.cache.keys()] },
    })
    if (!servers.length) return

    const now = Math.floor(Date.now() / 1000)
    const footerText = `Updated <t:${now}:R> · next update <t:${now + UPDATE_INTERVAL_MS / 1000}:R>`

    // Several guilds often track the same server: query each address once per cycle.
    const lookups = new Map()
    const lookup = (ip, mode) => {
        const key = `${mode}:${ip.toLowerCase()}`
        if (!lookups.has(key))
            lookups.set(
                key,
                fetchStatus(ip, mode).catch((error) => ({ error }))
            )
        return lookups.get(key)
    }

    for (const server of servers) {
        try {
            await updateOne(client, server, lookup, footerText)
        } catch (error) {
            console.error(
                `[serverStatusUpdater] "${server.serverName}" (${server.serverIp}) in ${server.guildId}:`,
                error?.message ?? error
            )
        }
    }
}

async function updateOne(client, server, lookup, footerText) {
    const { guildId, channelId, serverName, serverIp, gameMode } = server
    const guild = client.guilds.cache.get(guildId)
    // Channel deleted or bot lost access: skip (the tracker stays; /removeserverstatus cleans it up).
    const channel = guild?.channels.cache.get(channelId)
    if (!channel?.isTextBased()) return
    if (!channel.permissionsFor(client.user)?.has(NEEDED_PERMS)) return

    const data = await lookup(serverIp, gameMode)
    let payload
    if (data?.error) {
        const { containers, flags } = buildContainer({
            color: 'warn',
            title: `⚠️ ${serverName || serverIp}`,
            description: `Could not reach the status API for \`${serverIp}\`. Retrying next cycle.`,
            footerText,
        })
        payload = { components: containers, flags }
    } else {
        payload = await buildStatusPayload({
            data,
            serverIp,
            serverName,
            gameMode,
            footerText,
        })
    }

    await sendOrUpdate(channel, server, payload)
}

// Edit the tracked message if it still exists, otherwise post a new one.
async function sendOrUpdate(channel, serverDoc, payload) {
    if (serverDoc.messageId) {
        const message = await channel.messages
            .fetch(serverDoc.messageId)
            .catch(() => null)
        if (message) {
            // files replace the old attachment instead of piling up next to it
            await message.edit({ ...payload, attachments: [] })
            return
        }
    }
    const newMessage = await channel.send(payload)
    await ServerStatus.updateOne(
        { _id: serverDoc._id },
        { messageId: newMessage.id }
    )
}
