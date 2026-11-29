const {
    SlashCommandBuilder,
    ChannelType,
    PermissionFlagsBits,
    InteractionContextType,
} = require('discord.js')
const { replyError, replyWarn, replyAction } = require('../../utils/embeds')
const ServerStatus = require('../../models/ServerStatus')
const { isValidHost } = require('./serverStatus')

const BOT_PERMS = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.AttachFiles,
]

module.exports = {
    data: new SlashCommandBuilder()
        .setName('addserverstatus')
        .setDescription('Add a Minecraft server to track its status.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) =>
            option
                .setName('servername')
                .setDescription('The name of the server.')
                .setRequired(true)
                .setMaxLength(64)
        )
        .addStringOption((option) =>
            option
                .setName('serverip')
                .setDescription('The IP address of the server.')
                .setRequired(true)
                .setMaxLength(260)
        )
        .addStringOption((option) =>
            option
                .setName('gamemode')
                .setDescription(
                    'The game mode of the server (Java or Bedrock).'
                )
                .setRequired(true)
                .addChoices(
                    { name: 'Java', value: 'java' },
                    { name: 'Bedrock', value: 'bedrock' }
                )
        )
        .addChannelOption((option) =>
            option
                .setName('channel')
                .setDescription(
                    'The channel where the server status will be posted.'
                )
                .addChannelTypes(ChannelType.GuildText)
                .setRequired(true)
        ),
    async execute(interaction) {
        if (
            !interaction.inCachedGuild() ||
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyError(
                interaction,
                'You need **Manage Server** to add server status tracking.'
            )
        }
        const serverName = interaction.options.getString('servername').trim()
        const serverIp = interaction.options.getString('serverip').trim()
        const gameMode = interaction.options.getString('gamemode')
        const channel = interaction.options.getChannel('channel')
        const guildId = interaction.guildId

        if (!isValidHost(serverIp)) {
            return replyError(
                interaction,
                'Enter a server address like `play.example.net` or `1.2.3.4:25565`.'
            )
        }
        // The updater silently skips channels it can't post in, so refuse up front.
        if (!channel.permissionsFor(interaction.client.user)?.has(BOT_PERMS)) {
            return replyError(
                interaction,
                `I need **View Channel**, **Send Messages** and **Attach Files** in <#${channel.id}>.`
            )
        }

        const existingEntry = await ServerStatus.findOne({
            guildId,
            serverIp,
            channelId: channel.id,
        })
        if (existingEntry) {
            return replyWarn(
                interaction,
                'This server is already being tracked in that channel.'
            )
        }

        await ServerStatus.create({
            guildId,
            channelId: channel.id,
            serverName,
            serverIp,
            gameMode,
        })

        return replyAction(interaction, {
            color: 'success',
            title: '✅ Tracking added',
            description: `**${serverName}** · \`${serverIp}\` (${gameMode === 'java' ? 'Java' : 'Bedrock'}) in <#${channel.id}>`,
            footerText:
                'The status message appears on the next update cycle (every 3 minutes).',
            ephemeral: true,
        })
    },
}
