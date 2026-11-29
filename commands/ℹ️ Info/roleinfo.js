const { SlashCommandBuilder, InteractionContextType } = require('discord.js')
const { buildContainer, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('roleinfo')
        .setDescription('Displays information about a specific role.')
        .setContexts(InteractionContextType.Guild)
        .addRoleOption((option) =>
            option
                .setName('role')
                .setDescription('The role to get information about')
                .setRequired(true)
        ),

    async execute(interaction) {
        if (!interaction.inCachedGuild()) {
            return replyError(
                interaction,
                'This command only works in servers the bot is in.'
            )
        }
        const role = interaction.options.getRole('role')
        const created = Math.floor(role.createdTimestamp / 1000)
        const roleFlags = [
            role.hoist && 'Hoisted',
            role.mentionable && 'Mentionable',
            role.managed && 'Managed',
        ].filter(Boolean)

        const { containers, flags } = buildContainer({
            // role.color is a number; 0 means "no colour"
            color: role.color || 'info',
            title: `🎭 ${role.name}`,
            description: `${role}  ·  \`${role.id}\``,
            thumbnailUrl: role.iconURL({ size: 128 }) ?? undefined,
            fields: [
                { name: 'Color', value: `\`${role.hexColor}\``, inline: true },
                // members cache only holds cached members — good enough as a count hint
                {
                    name: 'Members',
                    value: `**${role.members.size}**`,
                    inline: true,
                },
                {
                    name: 'Position',
                    value: `**${role.position}**`,
                    inline: true,
                },
                {
                    name: 'Created',
                    value: `<t:${created}:D> (<t:${created}:R>)`,
                },
                {
                    name: 'Flags',
                    value: roleFlags.length ? roleFlags.join(' · ') : 'None',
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
