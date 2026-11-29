// commands/⚙️ Admin/verify.js
// MULTI-SERVER: verify config (channel, role) lives in GuildSettings.
// NO GATE — the verify system just shows a captcha panel and grants the role.

const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
} = require('discord.js')
const {
    isVerifyEnabled,
    ensureVerifyRole,
    verifyRoleProblem,
    refreshVerifyMessage,
    getVerifySettings,
} = require('../../functions/verifyService')
const { MAX_ATTEMPTS } = require('../../functions/verifyCaptcha')
const { updateSettings } = require('../../utils/guildSettings')
const { replyAction, replySuccess, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('verify')
        .setDescription('Manage the captcha verification system')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setDMPermission(false)
        .addSubcommand((sub) =>
            sub
                .setName('setup')
                .setDescription(
                    'Configure the verify channel + role for this server (Manage Server)'
                )
                .addChannelOption((o) =>
                    o
                        .setName('channel')
                        .setDescription(
                            'The verify channel where the Verify button panel is posted'
                        )
                        .setRequired(true)
                        .addChannelTypes(ChannelType.GuildText)
                )
                .addRoleOption((o) =>
                    o
                        .setName('role')
                        .setDescription(
                            'The verified role to grant (auto-created if omitted)'
                        )
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('panel')
                .setDescription(
                    'Refresh or post the Verify button panel (Manage Server)'
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('status')
                .setDescription('Check the verification system status')
        ),

    async execute(interaction) {
        const client = interaction.client
        const sub = interaction.options.getSubcommand()

        if (
            !interaction.inGuild() ||
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyError(
                interaction,
                'You need the **Manage Server** permission to manage verification.'
            )
        }

        if (sub === 'setup') {
            const channel = interaction.options.getChannel('channel')
            const picked = interaction.options.getRole('role')
            await interaction.deferReply({ ephemeral: true })

            const me = interaction.guild.members.me
            const missing =
                channel
                    .permissionsFor(me)
                    ?.missing([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.AttachFiles,
                    ]) ?? []
            if (missing.length) {
                return replyError(
                    interaction,
                    `I'm missing **${missing.join(', ')}** in <#${channel.id}>.`
                )
            }
            if (picked) {
                const problem = verifyRoleProblem(interaction.guild, picked)
                if (problem) return replyError(interaction, problem)
            } else if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
                return replyError(
                    interaction,
                    'I need the **Manage Roles** permission to create and assign the verified role.'
                )
            }

            await updateSettings(interaction.guildId, {
                verify: {
                    channelId: channel.id,
                    roleId: picked?.id ?? null,
                    roleName: picked?.name ?? 'Verified',
                },
            })
            let role = picked
            if (!role) {
                role = await ensureVerifyRole(interaction.guild).catch(
                    () => null
                )
                if (!role)
                    return replyError(
                        interaction,
                        'Could not create the verified role. Check my **Manage Roles** permission.'
                    )
                await updateSettings(interaction.guildId, {
                    'verify.roleId': role.id,
                    'verify.roleName': role.name,
                })
                const problem = verifyRoleProblem(interaction.guild, role)
                if (problem)
                    return replyError(
                        interaction,
                        `Saved, but members can't be verified yet: ${problem}`
                    )
            }
            const panel = await refreshVerifyMessage(
                client,
                interaction.guildId
            ).catch(() => null)
            return replyAction(interaction, {
                color: panel ? 'success' : 'warn',
                title: '🛡️ Verification configured',
                fields: [
                    {
                        name: 'Channel',
                        value: `<#${channel.id}>`,
                        inline: true,
                    },
                    { name: 'Role', value: `<@&${role.id}>`, inline: true },
                ],
                footerText: panel
                    ? undefined
                    : 'Could not post the panel — run /verify panel after fixing channel permissions.',
            })
        }

        if (sub === 'panel') {
            await interaction.deferReply({ ephemeral: true })
            const v = await getVerifySettings(interaction.guildId)
            if (!v?.channelId)
                return replyError(
                    interaction,
                    'No verify channel is configured. Run `/verify setup` first.'
                )
            const msg = await refreshVerifyMessage(
                client,
                interaction.guildId
            ).catch(() => null)
            if (!msg)
                return replyError(
                    interaction,
                    `Could not post the panel in <#${v.channelId}>. Check that I can view and send messages there.`
                )
            return replySuccess(
                interaction,
                `Verify panel refreshed in <#${v.channelId}>.`
            )
        }

        if (sub === 'status') {
            const v = await getVerifySettings(interaction.guildId)
            const enabled = await isVerifyEnabled(interaction.guildId)
            const role = v?.roleId
                ? interaction.guild.roles.cache.get(v.roleId)
                : null
            const problem = enabled
                ? verifyRoleProblem(interaction.guild, role)
                : null
            return replyAction(interaction, {
                color: !enabled ? 'neutral' : problem ? 'warn' : 'success',
                title: `🛡️ Verification · ${enabled ? 'on' : 'off'}`,
                fields: [
                    {
                        name: 'Channel',
                        value: v?.channelId
                            ? `<#${v.channelId}>`
                            : 'not set — run `/verify setup`',
                        inline: true,
                    },
                    {
                        name: 'Role',
                        value: role ? `<@&${role.id}>` : '—',
                        inline: true,
                    },
                    {
                        name: 'Captcha',
                        value: `**8** chars · multiple choice · **${MAX_ATTEMPTS}** attempts`,
                        inline: false,
                    },
                    ...(problem ? [{ name: 'Problem', value: problem }] : []),
                ],
            })
        }
    },
}
