const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError, replyWarn, replyAction } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('lock')
        .setDescription(
            'Locks the channel to prevent messages from being sent.'
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageChannels
            )
        ) {
            return replyError(
                interaction,
                'You need the `Manage Channels` permission to lock this channel.'
            )
        }

        const channel = interaction.channel
        // Threads have no permission overwrites of their own.
        if (!channel?.permissionOverwrites) {
            return replyError(
                interaction,
                'This channel type cannot be locked.'
            )
        }
        const me = channel.permissionsFor(interaction.guild.members.me)
        if (
            !me?.has([
                PermissionFlagsBits.ManageChannels,
                PermissionFlagsBits.ManageRoles,
            ])
        ) {
            return replyError(
                interaction,
                'I need the `Manage Channels` and `Manage Permissions` permissions in this channel.'
            )
        }

        const everyone = interaction.guild.roles.everyone
        if (
            !channel
                .permissionsFor(everyone)
                .has(PermissionFlagsBits.SendMessages)
        ) {
            return replyWarn(interaction, 'This channel is already locked.')
        }

        try {
            await channel.permissionOverwrites.edit(
                everyone,
                { SendMessages: false },
                {
                    reason: `Locked by ${interaction.user.tag}`,
                }
            )
        } catch (error) {
            console.error('[lock] Failed:', error)
            return replyError(
                interaction,
                `Failed to lock the channel: ${error.message}`
            )
        }

        await replyAction(interaction, {
            color: 'error',
            title: '🔒 Channel locked',
            description: `<#${channel.id}> is locked — only roles with explicit access can send messages.`,
            ephemeral: true,
        })
    },
}
