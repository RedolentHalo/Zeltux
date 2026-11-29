const { SlashCommandBuilder, InteractionContextType } = require('discord.js')
const { buildContainer, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('serverinfo')
        .setDescription('Displays information about the server.')
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (!interaction.inCachedGuild()) {
            return replyError(
                interaction,
                'This command only works in servers the bot is in.'
            )
        }
        const guild = interaction.guild
        const created = Math.floor(guild.createdTimestamp / 1000)

        const { containers, flags } = buildContainer({
            color: 'info',
            title: `🏠 ${guild.name}`,
            description: `\`${guild.id}\``,
            thumbnailUrl: guild.iconURL({ size: 256 }) ?? undefined,
            fields: [
                { name: 'Owner', value: `<@${guild.ownerId}>`, inline: true },
                {
                    name: 'Members',
                    value: `**${guild.memberCount.toLocaleString()}**`,
                    inline: true,
                },
                {
                    name: 'Roles',
                    value: `**${guild.roles.cache.size}**`,
                    inline: true,
                },
                {
                    name: 'Channels',
                    value: `**${guild.channels.cache.size}**`,
                    inline: true,
                },
                {
                    name: 'Boosts',
                    value: `**${guild.premiumSubscriptionCount ?? 0}** (tier ${guild.premiumTier})`,
                    inline: true,
                },
                {
                    name: 'Locale',
                    value: `\`${guild.preferredLocale}\``,
                    inline: true,
                },
                {
                    name: 'Created',
                    value: `<t:${created}:D> (<t:${created}:R>)`,
                },
            ],
        })
        // Mentions are for display only — never ping the role/user/owner shown.
        await interaction.reply({
            components: containers,
            flags,
            allowedMentions: { parse: [] },
        })
    },
}
