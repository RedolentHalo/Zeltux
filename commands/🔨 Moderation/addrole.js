// commands/🔨 Moderation/addrole.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyAction, replyError, replyWarn } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('addrole')
        .setDescription('Give a role to a member')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
        .addUserOption((o) =>
            o
                .setName('user')
                .setDescription('The member to give the role to')
                .setRequired(true)
        )
        .addRoleOption((o) =>
            o
                .setName('role')
                .setDescription('The role to assign')
                .setRequired(true)
        )
        .addStringOption((o) =>
            o.setName('reason').setDescription('Reason').setMaxLength(500)
        ),

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles)
        ) {
            return replyError(
                interaction,
                'You need the `Manage Roles` permission to use this.'
            )
        }
        const user = interaction.options.getUser('user')
        const role = interaction.options.getRole('role')
        const reason = interaction.options.getString('reason') ?? 'Role added'

        if (role.id === interaction.guild.roles.everyone.id) {
            return replyError(
                interaction,
                'Pick a specific role - @everyone cannot be assigned.'
            )
        }
        if (role.managed) {
            return replyError(
                interaction,
                `The **${role.name}** role is managed by an integration and cannot be assigned.`
            )
        }

        const member = await interaction.guild.members
            .fetch(user.id)
            .catch(() => null)
        if (!member) {
            return replyError(interaction, 'That user is not in this server.')
        }

        // Owner bypasses; everyone else (admins included) is bound by Discord's role hierarchy.
        if (
            interaction.user.id !== interaction.guild.ownerId &&
            role.comparePositionTo(interaction.member.roles.highest) >= 0
        ) {
            return replyError(
                interaction,
                `The **${role.name}** role is at or above your highest role.`
            )
        }
        if (
            member.id !== interaction.user.id &&
            interaction.user.id !== interaction.guild.ownerId &&
            member.roles.highest.comparePositionTo(
                interaction.member.roles.highest
            ) >= 0
        ) {
            return replyError(
                interaction,
                `You can't change roles of <@${member.id}> — their highest role is equal to or above yours.`
            )
        }
        // role.editable = I have Manage Roles AND the role is below my highest role.
        if (!role.editable) {
            return replyError(
                interaction,
                `I can't assign **${role.name}** — I need the \`Manage Roles\` permission and a role above it.`
            )
        }

        if (member.roles.cache.has(role.id)) {
            return replyWarn(
                interaction,
                `<@${member.id}> already has the **${role.name}** role.`
            )
        }

        try {
            await member.roles.add(
                role,
                `${reason} (by ${interaction.user.tag})`.slice(0, 512)
            )
        } catch (err) {
            return replyError(
                interaction,
                `Could not add the role: ${err.message}`
            )
        }

        return replyAction(interaction, {
            color: 'success',
            title: '➕ Role added',
            description: `Gave <@${member.id}> the <@&${role.id}> role.`,
            fields: [
                {
                    name: 'Moderator',
                    value: `<@${interaction.user.id}>`,
                    inline: true,
                },
                { name: 'Reason', value: reason },
            ],
            thumbnailUrl: user.displayAvatarURL({ size: 128 }),
            ephemeral: false,
        })
    },
}
