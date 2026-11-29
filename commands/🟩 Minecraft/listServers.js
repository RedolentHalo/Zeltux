const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
} = require('discord.js')
const { replyError, replyInfo, replyAction } = require('../../utils/embeds')
const ServerStatus = require('../../models/ServerStatus')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('listserverstatus')
        .setDescription('List all Minecraft servers being tracked.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (
            !interaction.inCachedGuild() ||
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyError(
                interaction,
                'You need **Manage Server** to view tracked servers.'
            )
        }
        // Scoped to this server: never list other guilds' trackers.
        const servers = await ServerStatus.find({
            guildId: interaction.guildId,
        }).lean()

        if (servers.length === 0) {
            return replyInfo(
                interaction,
                'No servers are tracked here yet. Add one with `/addserverstatus`.'
            )
        }

        const lines = servers.map(
            (s, i) =>
                `\`${i + 1}.\` **${s.serverName}** · \`${s.serverIp}\` · ${s.gameMode === 'bedrock' ? 'Bedrock' : 'Java'} · <#${s.channelId}>`
        )

        return replyAction(interaction, {
            color: 'info',
            title: '🟩 Tracked servers',
            description: lines.join('\n'),
            footerText: `${servers.length} tracked · remove with /removeserverstatus`,
            ephemeral: true,
        })
    },
}
