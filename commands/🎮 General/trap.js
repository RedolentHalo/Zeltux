// commands/🎮 General/trap.js
// MULTI-SERVER: every guild's trap config (channel, action, purge window) lives in
// models/GuildSettings.js. Staff runs `/trap setup` once to configure their server.

const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
} = require('discord.js')
const {
    getTrapStats,
    resetTrapStats,
    refreshTrapMessage,
} = require('../../functions/trapService')
const { getTrapSettings, updateSettings } = require('../../utils/guildSettings')
const { replyAction, replySuccess, replyError } = require('../../utils/embeds')

// What the bot needs for each trap action (on top of posting in the trap channel).
const ACTION_PERMS = {
    kick: [PermissionFlagsBits.KickMembers],
    ban: [PermissionFlagsBits.BanMembers],
    mute: [PermissionFlagsBits.ModerateMembers],
    alert: [],
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('trap')
        .setDescription('Manage the do-not-type trap and view statistics')
        .setDMPermission(false)
        .addSubcommand((sub) =>
            sub.setName('stats').setDescription('View current trap counters')
        )
        .addSubcommand((sub) =>
            sub
                .setName('setup')
                .setDescription(
                    'Configure the trap for this server (Manage Server only)'
                )
                .addChannelOption((o) =>
                    o
                        .setName('channel')
                        .setDescription('The do-not-type channel')
                        .setRequired(true)
                        .addChannelTypes(ChannelType.GuildText)
                )
                .addStringOption((o) =>
                    o
                        .setName('action')
                        .setDescription(
                            'What to do when someone types in the channel'
                        )
                        .setRequired(false)
                        .addChoices(
                            { name: 'Kick (default)', value: 'kick' },
                            { name: 'Ban', value: 'ban' },
                            { name: 'Mute (24h timeout)', value: 'mute' },
                            {
                                name: 'Alert only (no auto action)',
                                value: 'alert',
                            }
                        )
                )
                .addIntegerOption((o) =>
                    o
                        .setName('purge_minutes')
                        .setDescription(
                            "On kick: wipe this many minutes of the offender's recent messages server-wide"
                        )
                        .setRequired(false)
                        .setMinValue(0)
                        .setMaxValue(1440)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('refresh')
                .setDescription(
                    'Refresh or repost the trap warning message (Manage Server)'
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('reset')
                .setDescription('Reset trap counters (Administrator only)')
                .addStringOption((o) =>
                    o
                        .setName('metric')
                        .setDescription('Which counter to reset')
                        .setRequired(true)
                        .addChoices(
                            { name: 'All Counters', value: 'all' },
                            { name: 'Caught', value: 'caught' },
                            { name: 'Muted', value: 'muted' },
                            { name: 'Kicked', value: 'kicked' },
                            { name: 'Banned', value: 'banned' }
                        )
                )
        ),

    async execute(interaction) {
        if (!interaction.inGuild())
            return replyError(
                interaction,
                'This command only works in a server.'
            )
        const client = interaction.client
        const sub = interaction.options.getSubcommand()

        if (sub === 'setup') {
            if (
                !interaction.memberPermissions.has(
                    PermissionFlagsBits.ManageGuild
                )
            ) {
                return replyError(
                    interaction,
                    'You need the **Manage Server** permission to configure the trap.'
                )
            }
            const channel = interaction.options.getChannel('channel')
            const action = interaction.options.getString('action') ?? 'kick'
            const purgeMinutes =
                interaction.options.getInteger('purge_minutes') ?? 30
            const me = interaction.guild.members.me
            const missing = [
                ...(channel
                    .permissionsFor(me)
                    ?.missing([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                    ]) ?? []),
                ...me.permissions.missing(ACTION_PERMS[action]),
                ...(action === 'kick' && purgeMinutes > 0
                    ? me.permissions.missing([
                          PermissionFlagsBits.ManageMessages,
                      ])
                    : []),
            ]
            if (missing.length) {
                return replyError(
                    interaction,
                    `I'm missing **${[...new Set(missing)].join(', ')}** for the **${action}** trap in <#${channel.id}>.`
                )
            }
            await interaction.deferReply({ ephemeral: true })
            await updateSettings(interaction.guildId, {
                trap: { channelId: channel.id, action, purgeMinutes },
            })
            // Post / refresh the warning message right away.
            await refreshTrapMessage(client, interaction.guildId).catch(
                () => {}
            )
            return replyAction(interaction, {
                color: 'success',
                title: '🪤 Trap armed',
                fields: [
                    {
                        name: 'Channel',
                        value: `<#${channel.id}>`,
                        inline: true,
                    },
                    { name: 'Action', value: `**${action}**`, inline: true },
                    {
                        name: 'Purge',
                        value: `**${purgeMinutes}** min`,
                        inline: true,
                    },
                ],
                footerText:
                    'Staff, the owner, bots and members above my role are never punished.',
            })
        }

        if (sub === 'stats') {
            const settings = await getTrapSettings(interaction.guildId)
            const stats = await getTrapStats(interaction.guildId)
            return replyAction(interaction, {
                color: 'warn',
                title: '🪤 Trap stats',
                description: settings.channelId
                    ? `<#${settings.channelId}> · action **${settings.action ?? 'kick'}** · purge **${settings.purgeMinutes ?? 30}** min`
                    : 'Not configured — run `/trap setup`.',
                fields: [
                    {
                        name: 'Caught',
                        value: `**${stats.caught ?? 0}**`,
                        inline: true,
                    },
                    {
                        name: 'Muted',
                        value: `**${stats.muted ?? 0}**`,
                        inline: true,
                    },
                    {
                        name: 'Kicked',
                        value: `**${stats.kicked ?? 0}**`,
                        inline: true,
                    },
                    {
                        name: 'Banned',
                        value: `**${stats.banned ?? 0}**`,
                        inline: true,
                    },
                ],
            })
        }

        if (sub === 'refresh') {
            if (
                !interaction.memberPermissions.has(
                    PermissionFlagsBits.ManageGuild
                )
            ) {
                return replyError(
                    interaction,
                    'You need the **Manage Server** permission to refresh the trap message.'
                )
            }
            await interaction.deferReply({ ephemeral: true })
            const settings = await getTrapSettings(interaction.guildId)
            if (!settings?.channelId) {
                return replyError(
                    interaction,
                    'No trap channel is configured for this server. Run `/trap setup` first.'
                )
            }
            const msg = await refreshTrapMessage(
                client,
                interaction.guildId
            ).catch(() => null)
            if (!msg) {
                return replyError(
                    interaction,
                    `Could not post in <#${settings.channelId}>. Check that I can view and send messages there.`
                )
            }
            return replySuccess(
                interaction,
                `Warning message refreshed in <#${settings.channelId}>.`
            )
        }

        if (sub === 'reset') {
            if (
                !interaction.memberPermissions.has(
                    PermissionFlagsBits.Administrator
                )
            ) {
                return replyError(
                    interaction,
                    'You need the **Administrator** permission to reset trap counters.'
                )
            }
            const metric = interaction.options.getString('metric')
            await resetTrapStats(interaction.guildId, metric)
            await refreshTrapMessage(client, interaction.guildId).catch(
                () => {}
            )
            return replySuccess(
                interaction,
                `Reset ${metric === 'all' ? 'all trap counters' : `the \`${metric}\` counter`} to 0.`
            )
        }
    },
}
