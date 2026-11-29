// functions/verifyService.js
// MULTI-SERVER: verification settings (channelId, roleId, roleName) live in
// models/GuildSettings.js per guild. Every function takes a guildId and reads the live
// settings via utils/guildSettings.js (60s cache).
//
// No channel gate: the verify system shows a panel → captcha → grants the role.
// It never edits channel permission overwrites.

const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    PermissionsBitField,
    PermissionFlagsBits,
} = require('discord.js')
const { buildContainer } = require('../utils/embeds')
const InstallMessage = require('../models/InstallMessage')
const { getVerifySettings } = require('../utils/guildSettings')

const VERIFY_MESSAGE_KEY = 'verify'
const VERIFY_BUTTON_ID = 'verify_button'

// Granting any of these to whoever solves a captcha would hand strangers staff powers.
const DANGEROUS_PERMS = [
    PermissionFlagsBits.Administrator,
    PermissionFlagsBits.ManageGuild,
    PermissionFlagsBits.ManageRoles,
    PermissionFlagsBits.ManageChannels,
    PermissionFlagsBits.BanMembers,
    PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.ModerateMembers,
    PermissionFlagsBits.ManageMessages,
    PermissionFlagsBits.ManageWebhooks,
    PermissionFlagsBits.MentionEveryone,
]

const isVerifyEnabled = async (guildId) =>
    Boolean((await getVerifySettings(guildId))?.channelId)

/**
 * Why the bot can't hand out this role, or null when it can.
 * @param {import('discord.js').Guild} guild
 * @param {import('discord.js').Role} role
 */
function verifyRoleProblem(guild, role) {
    const me = guild.members.me
    if (!role) return 'The verified role is missing.'
    if (role.id === guild.id)
        return 'The verified role cannot be **@everyone**.'
    if (role.managed)
        return `<@&${role.id}> is managed by an integration and cannot be assigned.`
    if (role.permissions.any(DANGEROUS_PERMS))
        return `<@&${role.id}> has moderation/admin permissions — pick a plain member role.`
    if (!me?.permissions.has(PermissionFlagsBits.ManageRoles))
        return 'I need the **Manage Roles** permission.'
    if (me.roles.highest.comparePositionTo(role) <= 0)
        return `Move my highest role above <@&${role.id}> so I can assign it.`
    return null
}

async function ensureVerifyRole(guild) {
    const v = await getVerifySettings(guild.id)
    if (v.roleId) {
        const existing = await guild.roles.fetch(v.roleId).catch(() => null)
        if (existing) return existing
    }
    const name = v.roleName || 'Verified'
    let role = guild.roles.cache.find(
        (r) => !r.managed && r.name.toLowerCase() === name.toLowerCase()
    )
    if (!role) {
        role = await guild.roles.create({
            name,
            color: 0x57f287,
            hoist: false,
            mentionable: false,
            permissions: [PermissionsBitField.Flags.ViewChannel],
            reason: 'Verify role auto-created',
        })
    }
    return role
}

function buildVerifyPayload(guild) {
    const { containers, flags } = buildContainer({
        color: 'success',
        title: '🛡️ Verification',
        description: [
            `Welcome to **${guild.name}**.`,
            'Press **Verify** and solve a short captcha to unlock the server.',
            '-# By verifying you accept the server rules.',
        ].join('\n'),
    })
    const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(VERIFY_BUTTON_ID)
            .setLabel('Verify')
            .setStyle(ButtonStyle.Success)
    )
    containers[0].addActionRowComponents(row)
    return { components: containers, flags }
}

async function refreshVerifyMessage(client, guildId) {
    const v = await getVerifySettings(guildId)
    if (!v?.channelId) return null
    const channel = await client.channels.fetch(v.channelId).catch(() => null)
    if (!channel?.isTextBased() || channel.guildId !== guildId) return null
    const guild = channel.guild

    const payload = buildVerifyPayload(guild)
    const stored = await InstallMessage.findOne({
        guildId,
        key: VERIFY_MESSAGE_KEY,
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
        { guildId, key: VERIFY_MESSAGE_KEY },
        { channelId: channel.id, messageId: sent.id, updatedAt: new Date() },
        { upsert: true }
    )
    return sent
}

module.exports = {
    isVerifyEnabled,
    ensureVerifyRole,
    verifyRoleProblem,
    buildVerifyPayload,
    refreshVerifyMessage,
    getVerifySettings,
    VERIFY_MESSAGE_KEY,
    VERIFY_BUTTON_ID,
}
