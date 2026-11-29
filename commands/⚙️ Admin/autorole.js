const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyAction, replyError, replyInfo } = require('../../utils/embeds')
const AutoRole = require('../../models/AutoRoles') // The model to store the auto-role

const MAX_AUTOROLES = 10

module.exports = {
    data: new SlashCommandBuilder()
        .setName('autorole')
        .setDescription('Configure the auto-role system for new members')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setDMPermission(false)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('add')
                .setDescription(
                    'Set roles to be automatically assigned to new members'
                )
                .addRoleOption((option) =>
                    option
                        .setName('role')
                        .setDescription('The role to assign to new members')
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('remove')
                .setDescription('Remove a role from the auto-role system')
                .addRoleOption((option) =>
                    option
                        .setName('role')
                        .setDescription(
                            'The role to remove from auto-role assignments'
                        )
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('view')
                .setDescription('View all roles assigned to new members')
        ),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return replyError(
                interaction,
                'Auto-roles can only be configured in a server.'
            )
        }
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.Administrator
            )
        ) {
            return replyError(
                interaction,
                'You need the `Administrator` permission to manage auto-roles.'
            )
        }
        const { options, guild } = interaction
        const subcommand = options.getSubcommand()
        const serverId = guild.id

        if (subcommand === 'add') {
            const role = options.getRole('role')
            const me = guild.members.me
            if (role.id === guild.id) {
                return replyError(
                    interaction,
                    '**@everyone** is already given to everyone.'
                )
            }
            if (role.managed) {
                return replyError(
                    interaction,
                    `**${role.name}** is managed by an integration and can't be assigned.`
                )
            }
            if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) {
                return replyError(
                    interaction,
                    'I need the **Manage Roles** permission to give auto-roles.'
                )
            }
            if (role.position >= me.roles.highest.position) {
                return replyError(
                    interaction,
                    `I can't assign **${role.name}** — move my highest role above it first.`
                )
            }

            // Atomic: $addToSet + size guard instead of read-modify-save.
            const doc = await AutoRole.findOneAndUpdate(
                {
                    serverId,
                    [`roleIds.${MAX_AUTOROLES - 1}`]: { $exists: false },
                },
                { $addToSet: { roleIds: role.id } },
                { upsert: true, new: true }
            ).catch((error) => {
                // Upsert collided with the existing full doc (unique serverId).
                if (error?.code === 11000) return null
                throw error
            })
            if (!doc) {
                return replyError(
                    interaction,
                    `You can have at most **${MAX_AUTOROLES}** auto-roles.`
                )
            }

            return replyAction(interaction, {
                color: 'success',
                title: '✅ Auto-role added',
                description: `New members will get **${role.name}**.`,
                fields: [
                    {
                        name: 'Auto-roles',
                        value: `**${doc.roleIds.length}**`,
                        inline: true,
                    },
                ],
                ephemeral: false,
            })
        }

        if (subcommand === 'remove') {
            const role = options.getRole('role')
            const result = await AutoRole.updateOne(
                { serverId, roleIds: role.id },
                { $pull: { roleIds: role.id } }
            )
            if (!result.modifiedCount) {
                return replyError(
                    interaction,
                    `**${role.name}** is not an auto-role.`
                )
            }
            return replyAction(interaction, {
                color: 'error',
                title: '🗑️ Auto-role removed',
                description: `New members will no longer get **${role.name}**.`,
                ephemeral: false,
            })
        }

        if (subcommand === 'view') {
            const doc = await AutoRole.findOne({ serverId }).lean()
            if (!doc?.roleIds?.length) {
                return replyInfo(
                    interaction,
                    'No auto-roles set. Add one with `/autorole add`.'
                )
            }

            const lines = doc.roleIds.map((roleId) =>
                guild.roles.cache.has(roleId)
                    ? // Names, not mentions: this reply is public and V2 text pings.
                      `**${guild.roles.cache.get(roleId).name}** \`${roleId}\``
                    : `~~Deleted role~~ \`${roleId}\``
            )
            return replyAction(interaction, {
                color: 'info',
                title: '🎭 Auto-roles',
                description: lines.join('\n'),
                ephemeral: false,
            })
        }
    },
}
