const { SlashCommandBuilder, InteractionContextType } = require('discord.js')
const { buildContainer, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('userinfo')
        .setDescription('Displays information about a user.')
        .setContexts(InteractionContextType.Guild)
        .addUserOption((option) =>
            option.setName('target').setDescription('Select a user')
        ),

    async execute(interaction) {
        if (!interaction.inCachedGuild()) {
            return replyError(
                interaction,
                'This command only works in servers the bot is in.'
            )
        }
        const user = interaction.options.getUser('target') || interaction.user
        // The target may not be (or no longer be) a member of this server.
        const member = await interaction.guild.members
            .fetch(user.id)
            .catch(() => null)
        const created = Math.floor(user.createdTimestamp / 1000)

        const fields = [
            {
                name: 'Account created',
                value: `<t:${created}:D> (<t:${created}:R>)`,
            },
        ]
        if (member) {
            const joined = Math.floor(member.joinedTimestamp / 1000)
            const roles = member.roles.cache
                .filter((role) => role.id !== interaction.guild.id)
                .sort((a, b) => b.position - a.position)
            const shown = roles.first(20).map(String).join(' ')
            fields.push(
                {
                    name: 'Joined server',
                    value: `<t:${joined}:D> (<t:${joined}:R>)`,
                },
                {
                    name: `Roles (${roles.size})`,
                    value: roles.size
                        ? shown +
                          (roles.size > 20 ? ` +${roles.size - 20} more` : '')
                        : 'None',
                }
            )
        }

        const { containers, flags } = buildContainer({
            color: member?.displayColor || 'info',
            title: `👤 ${user.username}${user.bot ? ' 🤖' : ''}`,
            description: `${user}  ·  \`${user.id}\`${member ? '' : '\n-# Not a member of this server'}`,
            thumbnailUrl: (member ?? user).displayAvatarURL({ size: 128 }),
            fields,
        })
        // Mentions are for display only — never ping the role/user/owner shown.
        await interaction.reply({
            components: containers,
            flags,
            allowedMentions: { parse: [] },
        })
    },
}
