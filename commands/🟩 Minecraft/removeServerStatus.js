const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
} = require('discord.js')
const { replyError, replySuccess } = require('../../utils/embeds')
const ServerStatus = require('../../models/ServerStatus')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('removeserverstatus')
        .setDescription('Remove a Minecraft server from tracking.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setContexts(InteractionContextType.Guild)
        .addStringOption((option) =>
            option
                .setName('servername')
                .setDescription('The name of the server to remove.')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('serverip')
                .setDescription('The IP address of the server to remove.')
                .setRequired(true)
        ),

    async execute(interaction) {
        if (
            !interaction.inCachedGuild() ||
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyError(
                interaction,
                'You need **Manage Server** to remove server status tracking.'
            )
        }
        const serverName = interaction.options.getString('servername').trim()
        const serverIp = interaction.options.getString('serverip').trim()

        // guildId scope: a server name/IP match in ANOTHER guild must never be deleted from here.
        const server = await ServerStatus.findOneAndDelete({
            guildId: interaction.guildId,
            serverName,
            serverIp,
        })

        if (!server) {
            return replyError(
                interaction,
                `No tracked server here named **${serverName}** with IP \`${serverIp}\`. See \`/listserverstatus\`.`
            )
        }

        if (server.messageId) {
            try {
                const channel = await interaction.guild.channels.fetch(
                    server.channelId
                )
                const message = await channel.messages.fetch(server.messageId)
                await message.delete()
            } catch {
                // channel/message already gone or no permission — the tracker is removed either way
            }
        }

        return replySuccess(
            interaction,
            `Stopped tracking **${serverName}** (\`${serverIp}\`).`
        )
    },
}
