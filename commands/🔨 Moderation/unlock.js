const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError, replyWarn, replyAction } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('unlock')
        .setDescription('Unlocks the channel to allow messages to be sent.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageChannels
            )
        ) {
            return replyError(
                interaction,
                'You need the `Manage Channels` permission to unlock this channel.'
            )
        }

        const channel = interaction.channel
        // Threads have no permission overwrites of their own.
        if (!channel?.permissionOverwrites) {
            return replyError(
                interaction,
                'This channel type cannot be unlocked.'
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
            channel
                .permissionsFor(everyone)
                .has(PermissionFlagsBits.SendMessages)
        ) {
            return replyWarn(interaction, 'This channel is already unlocked.')
        }

        try {
            await channel.permissionOverwrites.edit(
                everyone,
                { SendMessages: true },
                {
                    reason: `Unlocked by ${interaction.user.tag}`,
                }
            )
        } catch (error) {
            console.error('[unlock] Failed:', error)
            return replyError(
                interaction,
                `Failed to unlock the channel: ${error.message}`
            )
        }

        await replyAction(interaction, {
            color: 'success',
            title: '🔓 Channel unlocked',
            description: `Everyone can send messages in <#${channel.id}> again.`,
            ephemeral: true,
        })
    },
}
