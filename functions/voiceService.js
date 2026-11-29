// functions/voiceService.js
// MULTI-SERVER: the voice lobby channel is per-guild, read from models/GuildSettings.js
// via utils/guildSettings.js. Every room is keyed by guildId in models/VoiceRoom.js.

const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    MessageFlags,
    StringSelectMenuBuilder,
    UserSelectMenuBuilder,
    PermissionsBitField,
    PermissionFlagsBits,
} = require('discord.js')
const VoiceRoom = require('../models/VoiceRoom')
const { getVoiceSettings } = require('../utils/guildSettings')
const { buildContainer } = require('../utils/embeds')

const CV_PRIVACY_ID = 'cv_privacy'
const CV_RENAME_ID = 'cv_rename'
const CV_RENAME_MODAL_ID = 'cv_rename_modal'
const CV_RENAME_INPUT_ID = 'cv_name'
const CV_LIMIT_ID = 'cv_limit'
const CV_INVITE_ID = 'cv_invite'

const VOICE_MEMBER_ALLOW = {
    ViewChannel: true,
    Connect: true,
    ReadMessageHistory: true,
}
// Keeps the bot able to see/manage the room after @everyone is denied.
const VOICE_BOT_ALLOW = { ...VOICE_MEMBER_ALLOW, SendMessages: true }

// What the bot needs in the lobby/category to spawn and move people into rooms.
const ROOM_PERMS = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.Connect,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.MoveMembers,
]

const LIMIT_OPTIONS = [0, 2, 3, 4, 5, 6, 8, 10]
const limitLabel = (n) => (n ? `${n} users` : 'Unlimited')

const baseVoiceName = (username) =>
    `${String(username).replace(/[`\\]/g, '').trim().slice(0, 88) || 'member'}'s VC`

const humanCount = (channel) => channel.members.filter((m) => !m.user.bot).size

async function getNextVoiceNumber(guildId) {
    const last = await VoiceRoom.findOne({ guildId })
        .sort({ sequenceNumber: -1 })
        .lean()
    return (last?.sequenceNumber ?? 0) + 1
}

function isPrivateVoice(channel) {
    const everyoneId = channel.guild.roles.everyone.id
    const ow = channel.permissionOverwrites.cache.get(everyoneId)
    return Boolean(ow?.deny.has(PermissionsBitField.Flags.Connect))
}

function canControlVoice(row, member) {
    if (!member) return false
    if (member.id === row.ownerId) return true
    return Boolean(
        member.permissions?.has?.(PermissionsBitField.Flags.ManageChannels)
    )
}

/** Make a room private (deny @everyone; owner + bot keep access) or public. Throws on failure. */
async function setRoomPrivacy(channel, row, makePrivate, actorId) {
    const everyoneId = channel.guild.roles.everyone.id
    if (!makePrivate) {
        await channel.permissionOverwrites.delete(
            everyoneId,
            `Privacy set to public by ${actorId}`
        )
        return
    }
    // Bot + owner overwrites first so the bot never locks itself out of its own room.
    await channel.permissionOverwrites.edit(
        channel.client.user.id,
        VOICE_BOT_ALLOW,
        { reason: 'Keep bot access to voice room' }
    )
    await channel.permissionOverwrites.edit(row.ownerId, VOICE_MEMBER_ALLOW, {
        reason: `Voice channel owner: ${row.ownerId}`,
    })
    await channel.permissionOverwrites.edit(
        everyoneId,
        { ViewChannel: false, Connect: false },
        { reason: `Privacy set to private by ${actorId}` }
    )
}

function buildVoicePanelPayload(channel, row) {
    const priv = isPrivateVoice(channel)
    const { containers, flags } = buildContainer({
        color: 'brand',
        title: '🔊 Voice room',
        fields: [
            { name: 'Owner', value: `<@${row.ownerId}>`, inline: true },
            {
                name: 'Privacy',
                value: priv ? '🔒 Private' : '🌐 Public',
                inline: true,
            },
            {
                name: 'Limit',
                value: limitLabel(channel.userLimit ?? 0),
                inline: true,
            },
        ],
    })
    containers[0].addActionRowComponents(
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(CV_RENAME_ID)
                .setLabel('Rename Room')
                .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
                .setCustomId(CV_PRIVACY_ID)
                .setLabel(priv ? 'Set Public' : 'Set Private')
                .setStyle(priv ? ButtonStyle.Success : ButtonStyle.Primary)
        ),
        new ActionRowBuilder().addComponents(
            new StringSelectMenuBuilder()
                .setCustomId(CV_LIMIT_ID)
                .setPlaceholder('User Limit')
                .addOptions(
                    LIMIT_OPTIONS.map((n) => ({
                        label: limitLabel(n),
                        value: String(n),
                        default: (channel.userLimit ?? 0) === n,
                    }))
                )
        ),
        new ActionRowBuilder().addComponents(
            new UserSelectMenuBuilder()
                .setCustomId(CV_INVITE_ID)
                .setPlaceholder('Invite a member')
                .setMaxValues(5)
        )
    )
    return { components: containers, flags }
}

async function refreshVoicePanel(channel, row) {
    if (!row?.panelMessageId) return
    const message = await channel.messages
        .fetch(row.panelMessageId)
        .catch(() => null)
    if (!message || message.author.id !== channel.client.user.id) return
    const payload = buildVoicePanelPayload(channel, row)
    if (message.flags.has(MessageFlags.IsComponentsV2)) {
        await message.edit(payload).catch(() => {})
        return
    }
    // Legacy embed panel: repost as V2 instead of converting in place.
    await message.delete().catch(() => {})
    const sent = await channel.send(payload).catch(() => null)
    if (sent)
        await VoiceRoom.updateOne({ _id: row._id }, { panelMessageId: sent.id })
}

/** Delete a room's channel and its row. Keeps the row when the channel still exists but can't be deleted. */
async function deleteRoom(channel, row, reason) {
    if (channel) {
        const ok = await channel
            .delete(reason)
            .then(() => true)
            .catch((err) => err?.code === 10003) // Unknown Channel
        if (!ok) return false
    }
    await VoiceRoom.deleteOne({ _id: row._id })
    return true
}

/** Remove rooms left behind by a restart: missing channels or rooms nobody is in. */
async function sweepOrphanRooms(guild) {
    const rows = await VoiceRoom.find({ guildId: guild.id }).lean()
    for (const row of rows) {
        const channel = await guild.channels
            .fetch(row.channelId)
            .catch(() => null)
        if (!channel?.isVoiceBased()) await deleteRoom(null, row)
        else if (humanCount(channel) === 0)
            await deleteRoom(
                channel,
                row,
                'Voice room orphaned (empty after restart)'
            )
    }
}

/** Boot-time sweep across every cached guild (optional; rooms are also swept lazily per guild). */
async function cleanupOrphanRooms(client) {
    for (const guild of client.guilds.cache.values()) {
        swept.add(guild.id)
        await sweepOrphanRooms(guild).catch((err) =>
            console.error(
                `[voice] orphan sweep failed for ${guild.id}:`,
                err.message
            )
        )
    }
}

const swept = new Set() // guilds whose orphans were cleaned since boot
const spawning = new Set() // `${guildId}:${userId}` with a spawn in flight

async function handleVoiceStateUpdate(oldState, newState, client) {
    const guild = newState.guild
    if (!swept.has(guild.id)) {
        swept.add(guild.id)
        await sweepOrphanRooms(guild).catch((err) =>
            console.error('[voice] orphan sweep failed:', err.message)
        )
    }

    // LEAVE a room first: if the member hopped from their room to the lobby, the old
    // room must be gone before spawn decides whether to reuse it.
    if (oldState.channelId && oldState.channelId !== newState.channelId) {
        await cleanupVoiceRoom(oldState)
    }

    const lobbyId = (await getVoiceSettings(guild.id))?.lobbyChannelId
    if (
        lobbyId &&
        newState.channelId === lobbyId &&
        newState.channelId !== oldState.channelId
    ) {
        await spawnVoiceRoom(newState, client)
    }
}

async function spawnVoiceRoom(newState) {
    const member = newState.member
    if (!member || member.user?.bot) return
    const guild = newState.guild
    const key = `${guild.id}:${member.id}`
    if (spawning.has(key)) return
    spawning.add(key)
    try {
        const owned = await VoiceRoom.findOne({
            guildId: guild.id,
            ownerId: member.id,
        })
            .sort({ createdAt: -1 })
            .lean()
        if (owned) {
            const existing = await guild.channels
                .fetch(owned.channelId)
                .catch(() => null)
            if (existing?.isVoiceBased()) {
                await member.voice
                    .setChannel(existing, 'Rejoined own voice channel')
                    .catch(() => {})
                return
            }
            await VoiceRoom.deleteOne({ _id: owned._id })
        }

        const parent = newState.channel?.parent ?? null
        if (
            !(parent ?? newState.channel)
                ?.permissionsFor(guild.members.me)
                ?.has(ROOM_PERMS)
        )
            return

        const seq = await getNextVoiceNumber(guild.id)
        let channel
        try {
            channel = await guild.channels.create({
                name: `${baseVoiceName(member.user.username)} | ${String(seq).padStart(2, '0')}`.slice(
                    0,
                    100
                ),
                type: ChannelType.GuildVoice,
                parent: parent?.id,
                reason: `Create-voice joined by ${member.id}`,
            })
        } catch (err) {
            console.error('[voice] Channel creation failed:', err.message)
            return
        }

        let row
        try {
            row = await VoiceRoom.create({
                guildId: guild.id,
                channelId: channel.id,
                ownerId: member.id,
                sequenceNumber: seq,
            })
        } catch (err) {
            console.error('[voice] Room save failed:', err.message)
            await channel.delete('Room could not be saved').catch(() => {})
            return
        }
        await channel.permissionOverwrites
            .edit(member.id, VOICE_MEMBER_ALLOW, {
                reason: `Voice channel owner: ${member.id}`,
            })
            .catch(() => {})

        const moved = await member.voice
            .setChannel(channel, 'Moved to personal voice channel')
            .catch(() => null)
        if (!moved) {
            await deleteRoom(channel, row, 'Owner never connected')
            return
        }

        const message = await channel
            .send(buildVoicePanelPayload(channel, row))
            .catch(() => null)
        if (message)
            await VoiceRoom.updateOne(
                { _id: row._id },
                { panelMessageId: message.id }
            )
    } finally {
        spawning.delete(key)
    }
}

async function cleanupVoiceRoom(oldState) {
    const channel = oldState.channel
    if (!channel) return
    const row = await VoiceRoom.findOne({
        guildId: oldState.guild.id,
        channelId: channel.id,
    }).lean()
    if (!row) return
    if (humanCount(channel) === 0) {
        await deleteRoom(channel, row, 'Voice channel emptied')
        return
    }
    if (oldState.id === row.ownerId) {
        const nextOwner = channel.members.find((m) => !m.user.bot)
        if (!nextOwner) return
        await VoiceRoom.updateOne({ _id: row._id }, { ownerId: nextOwner.id })
        await channel.permissionOverwrites
            .edit(nextOwner.id, VOICE_MEMBER_ALLOW, {
                reason: `Voice channel owner: ${nextOwner.id}`,
            })
            .catch(() => {})
        const { containers, flags } = buildContainer({
            color: 'info',
            description: `👑 <@${nextOwner.id}> is the new room owner.`,
        })
        await channel
            .send({
                components: containers,
                flags,
                allowedMentions: { users: [] },
            })
            .catch(() => {})
        await refreshVoicePanel(channel, { ...row, ownerId: nextOwner.id })
    }
}

module.exports = {
    handleVoiceStateUpdate,
    spawnVoiceRoom,
    cleanupVoiceRoom,
    cleanupOrphanRooms,
    buildVoicePanelPayload,
    refreshVoicePanel,
    canControlVoice,
    setRoomPrivacy,
    isPrivateVoice,
    VOICE_MEMBER_ALLOW,
    ROOM_PERMS,
    CV_PRIVACY_ID,
    CV_RENAME_ID,
    CV_RENAME_MODAL_ID,
    CV_RENAME_INPUT_ID,
    CV_LIMIT_ID,
    CV_INVITE_ID,
    limitLabel,
    LIMIT_OPTIONS,
}
