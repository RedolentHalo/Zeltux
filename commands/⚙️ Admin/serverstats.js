// commands/⚙️ Admin/serverstats.js
// MULTI-SERVER: every guild's stats config (text + voice channel) lives in GuildSettings.

const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
} = require('discord.js')
const {
    refreshStatsMessage,
    buildStatsCard,
} = require('../../functions/serverStatsService')
const {
    getServerStatsSettings,
    updateSettings,
} = require('../../utils/guildSettings')
const { replyAction, replySuccess, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('serverstats')
        .setDescription('Configure or view the live server report card')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setDMPermission(false)
        .addSubcommand((sub) =>
            sub
                .setName('setup')
                .setDescription(
                    'Configure the stats text + voice channels for this server (Manage Server)'
                )
                .addChannelOption((o) =>
                    o
                        .setName('text_channel')
                        .setDescription(
                            'The text channel to post the auto-refreshing stats card in'
                        )
                        .setRequired(true)
                        .addChannelTypes(
                            ChannelType.GuildText,
                            ChannelType.GuildAnnouncement
                        )
                )
                .addChannelOption((o) =>
                    o
                        .setName('voice_channel')
                        .setDescription(
                            'Optional: a voice channel whose name syncs to the live member count'
                        )
                        .addChannelTypes(ChannelType.GuildVoice)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('refresh')
                .setDescription(
                    'Refresh or post the stats card now (Manage Server)'
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('view')
                .setDescription('Show the current stats card here (ephemeral)')
        ),

    async execute(interaction) {
        if (!interaction.inGuild())
            return replyError(
                interaction,
                'This command only works in a server.'
            )
        const client = interaction.client
        const sub = interaction.options.getSubcommand()

        if (sub === 'view') {
            return replyAction(interaction, buildStatsCard(interaction.guild))
        }

        if (
            !interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyError(
                interaction,
                'You need the **Manage Server** permission to manage server stats.'
            )
        }

        if (sub === 'setup') {
            const textChannel = interaction.options.getChannel('text_channel')
            const voiceChannel = interaction.options.getChannel('voice_channel')
            const me = interaction.guild.members.me
            const missing =
                textChannel
                    .permissionsFor(me)
                    ?.missing([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.ReadMessageHistory,
                    ]) ?? []
            if (missing.length)
                return replyError(
                    interaction,
                    `I'm missing **${missing.join(', ')}** in <#${textChannel.id}>.`
                )
            if (
                voiceChannel &&
                !voiceChannel
                    .permissionsFor(me)
                    ?.has([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.ManageChannels,
                    ])
            ) {
                return replyError(
                    interaction,
                    `I need **ViewChannel** and **ManageChannels** on <#${voiceChannel.id}> to rename it.`
                )
            }
            await interaction.deferReply({ ephemeral: true })
            await updateSettings(interaction.guildId, {
                serverStats: {
                    textChannelId: textChannel.id,
                    voiceChannelId: voiceChannel?.id ?? null,
                },
            })
            const card = await refreshStatsMessage(
                client,
                interaction.guildId
            ).catch(() => null)
            return replyAction(interaction, {
                color: card ? 'success' : 'warn',
                title: '📊 Server stats configured',
                fields: [
                    {
                        name: 'Card',
                        value: `<#${textChannel.id}>`,
                        inline: true,
                    },
                    {
                        name: 'Counter',
                        value: voiceChannel ? `<#${voiceChannel.id}>` : '—',
                        inline: true,
                    },
                ],
                footerText: voiceChannel
                    ? 'Discord allows 2 renames per 10 min, so the counter updates every ~5 min.'
                    : undefined,
            })
        }

        if (sub === 'refresh') {
            await interaction.deferReply({ ephemeral: true })
            const settings = await getServerStatsSettings(interaction.guildId)
            if (!settings?.textChannelId) {
                return replyError(
                    interaction,
                    'No stats channel is configured. Run `/serverstats setup` first.'
                )
            }
            const ok = await refreshStatsMessage(
                client,
                interaction.guildId
            ).catch(() => null)
            if (!ok)
                return replyError(
                    interaction,
                    'Could not refresh the stats card. Check the configured channel and my permissions.'
                )
            return replySuccess(
                interaction,
                `Stats card refreshed in <#${settings.textChannelId}>.`
            )
        }
    },
}
