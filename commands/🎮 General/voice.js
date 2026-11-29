// commands/🎮 General/voice.js
// MULTI-SERVER: the voice lobby channel is per-guild, configured via `/voice setup`.
const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
} = require('discord.js')
const VoiceRoom = require('../../models/VoiceRoom')
const {
    canControlVoice,
    isPrivateVoice,
    refreshVoicePanel,
    buildVoicePanelPayload,
    setRoomPrivacy,
    VOICE_MEMBER_ALLOW,
    ROOM_PERMS,
    limitLabel,
} = require('../../functions/voiceService')
const { updateSettings } = require('../../utils/guildSettings')
const {
    replyAction,
    replyError,
    replyWarn,
    replySuccess,
    buildContainer,
} = require('../../utils/embeds')

async function resolveVoiceChannel(interaction) {
    let row = await VoiceRoom.findOne({
        guildId: interaction.guildId,
        channelId: interaction.channelId,
    }).lean()
    let channel = null
    if (row) {
        channel = await interaction.guild.channels
            .fetch(interaction.channelId)
            .catch(() => null)
    } else if (interaction.member.voice.channelId) {
        row = await VoiceRoom.findOne({
            guildId: interaction.guildId,
            channelId: interaction.member.voice.channelId,
        }).lean()
        if (row) channel = interaction.member.voice.channel
    }
    return { channel, row }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('voice')
        .setDescription('Control your dynamic voice channel')
        .setDMPermission(false)
        .addSubcommand((sub) =>
            sub
                .setName('setup')
                .setDescription(
                    'Configure the lobby channel that spawns personal voice rooms (Manage Server only)'
                )
                .addChannelOption((o) =>
                    o
                        .setName('lobby')
                        .setDescription(
                            'The lobby voice channel - joining it spawns a personal room'
                        )
                        .setRequired(true)
                        .addChannelTypes(ChannelType.GuildVoice)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('info')
                .setDescription('View info about the current voice room')
        )
        .addSubcommand((sub) =>
            sub
                .setName('panel')
                .setDescription(
                    'Post or refresh the settings panel in this channel'
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('rename')
                .setDescription('Rename your voice room')
                .addStringOption((o) =>
                    o
                        .setName('name')
                        .setDescription('New name')
                        .setRequired(true)
                        .setMaxLength(90)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('lock')
                .setDescription('Make the room private (deny @everyone)')
        )
        .addSubcommand((sub) =>
            sub.setName('unlock').setDescription('Make the room public')
        )
        .addSubcommand((sub) =>
            sub
                .setName('limit')
                .setDescription('Set the user limit')
                .addIntegerOption((o) =>
                    o
                        .setName('limit')
                        .setDescription('0 for unlimited, max 99')
                        .setRequired(true)
                        .setMinValue(0)
                        .setMaxValue(99)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('invite')
                .setDescription('Invite a member to your private room')
                .addUserOption((o) =>
                    o
                        .setName('user')
                        .setDescription('User to invite')
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('kick')
                .setDescription('Disconnect a member from your room')
                .addUserOption((o) =>
                    o
                        .setName('user')
                        .setDescription('Member to disconnect')
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('transfer')
                .setDescription('Transfer room ownership to another member')
                .addUserOption((o) =>
                    o
                        .setName('user')
                        .setDescription('New owner (must be in the room)')
                        .setRequired(true)
                )
        ),

    async execute(interaction) {
        if (!interaction.inGuild())
            return replyError(
                interaction,
                'This command only works in a server.'
            )
        const sub = interaction.options.getSubcommand()

        if (sub === 'setup') {
            if (
                !interaction.memberPermissions.has(
                    PermissionFlagsBits.ManageGuild
                )
            ) {
                return replyError(
                    interaction,
                    'You need the **Manage Server** permission to configure the voice lobby.'
                )
            }
            const lobby = interaction.options.getChannel('lobby')
            const me = interaction.guild.members.me
            // Rooms are created next to the lobby, so check where they'll live.
            const home = lobby.parent ?? lobby
            const missing =
                home.permissionsFor(me)?.missing(ROOM_PERMS) ?? ROOM_PERMS
            if (missing.length) {
                return replyError(
                    interaction,
                    `I'm missing **${missing.join(', ')}** in ${lobby.parent ? `the **${lobby.parent.name}** category` : `<#${lobby.id}>`}.`
                )
            }
            await updateSettings(interaction.guildId, {
                'voice.lobbyChannelId': lobby.id,
            })
            return replyAction(interaction, {
                color: 'success',
                title: '🔊 Voice lobby set',
                description: `Joining <#${lobby.id}> now spawns a personal room.`,
                footerText: me.permissions.has(PermissionFlagsBits.ManageRoles)
                    ? undefined
                    : 'Grant me Manage Roles so owners can lock rooms and invite members.',
            })
        }

        const { channel, row } = await resolveVoiceChannel(interaction)

        if (!channel || !row) {
            return replyError(
                interaction,
                'You are not inside a spawned temporary voice channel.'
            )
        }

        if (sub === 'info') {
            const members = [...channel.members.values()]
            return replyAction(interaction, {
                color: 'brand',
                title: `🔊 ${channel.name}`,
                fields: [
                    { name: 'Owner', value: `<@${row.ownerId}>`, inline: true },
                    {
                        name: 'Privacy',
                        value: isPrivateVoice(channel)
                            ? '🔒 Private'
                            : '🌐 Public',
                        inline: true,
                    },
                    {
                        name: 'Limit',
                        value: limitLabel(channel.userLimit ?? 0),
                        inline: true,
                    },
                    {
                        name: `Connected (${members.length})`,
                        value:
                            members.map((m) => `<@${m.id}>`).join(', ') ||
                            'Nobody',
                    },
                ],
            })
        }

        if (!canControlVoice(row, interaction.member)) {
            return replyError(
                interaction,
                'Only the channel owner or a moderator can manage this room.'
            )
        }

        if (sub === 'panel') {
            const message = await channel
                .send(buildVoicePanelPayload(channel, row))
                .catch(() => null)
            if (!message)
                return replyError(interaction, 'Failed to post the panel.')
            await VoiceRoom.updateOne(
                { _id: row._id },
                { panelMessageId: message.id }
            )
            return replySuccess(interaction, 'Voice panel posted.')
        }

        if (sub === 'rename') {
            const name = interaction.options
                .getString('name')
                .replace(/[\r\n]+/g, ' ')
                .replace(/[`\\]/g, '')
                .trim()
                .slice(0, 90)
            if (!name)
                return replyError(interaction, 'The name cannot be empty.')
            // Renames are rate-limited (2 per 10 min) and can queue; defer so the token outlives the wait.
            await interaction.deferReply({ ephemeral: true })
            try {
                await channel.setName(
                    name,
                    `Voice room renamed by ${interaction.user.id}`
                )
            } catch (err) {
                return replyError(
                    interaction,
                    `Could not rename: ${err.message}`
                )
            }
            await refreshVoicePanel(channel, row)
            return replySuccess(interaction, `Room renamed to **${name}**.`)
        }

        if (sub === 'lock') {
            try {
                await setRoomPrivacy(channel, row, true, interaction.user.id)
            } catch (err) {
                return replyError(interaction, `Could not lock: ${err.message}`)
            }
            await refreshVoicePanel(channel, row)
            return replySuccess(interaction, 'Room is now **private**.')
        }

        if (sub === 'unlock') {
            try {
                await setRoomPrivacy(channel, row, false, interaction.user.id)
            } catch (err) {
                return replyError(
                    interaction,
                    `Could not unlock: ${err.message}`
                )
            }
            await refreshVoicePanel(channel, row)
            return replySuccess(interaction, 'Room is now **public**.')
        }

        if (sub === 'limit') {
            const limit = interaction.options.getInteger('limit')
            try {
                await channel.edit(
                    { userLimit: limit },
                    `User limit changed by ${interaction.user.id}`
                )
            } catch (err) {
                return replyError(
                    interaction,
                    `Could not set limit: ${err.message}`
                )
            }
            await refreshVoicePanel(channel, row)
            return replySuccess(
                interaction,
                `User limit set to **${limitLabel(limit)}**.`
            )
        }

        if (sub === 'invite') {
            const targetUser = interaction.options.getUser('user')
            if (targetUser.id === row.ownerId) {
                return replyWarn(interaction, 'You are already the owner.')
            }
            if (targetUser.bot)
                return replyError(interaction, 'Bots cannot be invited.')
            try {
                await channel.permissionOverwrites.edit(
                    targetUser.id,
                    VOICE_MEMBER_ALLOW,
                    { reason: `Invited by ${interaction.user.id}` }
                )
            } catch (err) {
                return replyError(
                    interaction,
                    `Could not grant access: ${err.message}`
                )
            }
            try {
                // 24h single-use, so room invites don't pile up as permanent server invites.
                const invite = await channel.createInvite({
                    unique: true,
                    maxAge: 86400,
                    maxUses: 1,
                    reason: `Voice room invite by ${interaction.user.id}`,
                })
                const { containers, flags } = buildContainer({
                    color: 'info',
                    title: '🔊 Voice room invite',
                    description: `<@${interaction.user.id}> invited you to **${channel.name}** in **${interaction.guild.name}**.\nhttps://discord.gg/${invite.code}`,
                })
                await targetUser
                    .send({
                        components: containers,
                        flags,
                        allowedMentions: { parse: [] },
                    })
                    .catch(() => null)
            } catch {}
            return replySuccess(interaction, `Invited <@${targetUser.id}>.`)
        }

        if (sub === 'kick') {
            const targetUser = interaction.options.getUser('user')
            const targetMember = await interaction.guild.members
                .fetch(targetUser.id)
                .catch(() => null)
            if (!targetMember || targetMember.voice.channelId !== channel.id) {
                return replyError(
                    interaction,
                    'That user is not connected to your room.'
                )
            }
            if (targetMember.id === row.ownerId) {
                return replyError(interaction, 'You cannot kick the owner.')
            }
            if (
                targetMember.permissions.has(PermissionFlagsBits.MoveMembers) &&
                !interaction.memberPermissions.has(
                    PermissionFlagsBits.MoveMembers
                )
            ) {
                return replyError(
                    interaction,
                    'You cannot disconnect a moderator.'
                )
            }
            try {
                await targetMember.voice.disconnect(
                    `Disconnected from voice room by ${interaction.user.id}`
                )
                if (isPrivateVoice(channel))
                    await channel.permissionOverwrites
                        .delete(targetMember.id)
                        .catch(() => {})
            } catch (err) {
                return replyError(
                    interaction,
                    `Could not disconnect: ${err.message}`
                )
            }
            return replySuccess(
                interaction,
                `Disconnected <@${targetMember.id}>.`
            )
        }

        if (sub === 'transfer') {
            const targetUser = interaction.options.getUser('user')
            if (targetUser.id === row.ownerId) {
                return replyWarn(interaction, 'That user is already the owner.')
            }
            const targetMember = await interaction.guild.members
                .fetch(targetUser.id)
                .catch(() => null)
            if (
                !targetMember ||
                targetMember.voice.channelId !== channel.id ||
                targetMember.user.bot
            ) {
                return replyError(
                    interaction,
                    'The new owner must be a member connected to this voice channel.'
                )
            }
            await VoiceRoom.updateOne(
                { _id: row._id },
                { ownerId: targetMember.id }
            )
            await channel.permissionOverwrites
                .edit(targetMember.id, VOICE_MEMBER_ALLOW, {
                    reason: `Transferred ownership to ${targetMember.id}`,
                })
                .catch(() => {})
            await refreshVoicePanel(channel, {
                ...row,
                ownerId: targetMember.id,
            })
            return replySuccess(
                interaction,
                `Transferred ownership to <@${targetMember.id}>.`
            )
        }
    },
}
