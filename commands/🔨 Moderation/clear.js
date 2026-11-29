const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError, replyAction } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('clear')
        .setDescription(
            'Clears a specified number of messages from the channel.'
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addIntegerOption((option) =>
            option
                .setName('amount')
                .setDescription('Number of messages to delete (1-100)')
                .setRequired(true)
                .setMinValue(1)
                .setMaxValue(100)
        ),

    async execute(interaction) {
        const amount = interaction.options.getInteger('amount')
        const channel = interaction.channel

        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageMessages
            )
        ) {
            return replyError(
                interaction,
                'You need the `Manage Messages` permission to clear messages.'
            )
        }
        if (amount < 1 || amount > 100) {
            return replyError(
                interaction,
                'Please provide a number between 1 and 100.'
            )
        }
        if (typeof channel?.bulkDelete !== 'function') {
            return replyError(
                interaction,
                'Messages cannot be bulk-deleted in this channel.'
            )
        }
        const me = channel.permissionsFor(interaction.guild.members.me)
        if (
            !me?.has([
                PermissionFlagsBits.ManageMessages,
                PermissionFlagsBits.ReadMessageHistory,
            ])
        ) {
            return replyError(
                interaction,
                'I need the `Manage Messages` and `Read Message History` permissions in this channel.'
            )
        }

        let deleted
        try {
            // filterOld=true: Discord refuses to bulk-delete messages older than 14 days.
            deleted = await channel.bulkDelete(amount, true)
        } catch (error) {
            console.error('[clear] Failed:', error)
            return replyError(
                interaction,
                `Failed to delete messages: ${error.message}`
            )
        }

        const skipped = amount - deleted.size
        await replyAction(interaction, {
            color: 'info',
            title: '🧹 Messages cleared',
            description:
                `Deleted **${deleted.size}** message${deleted.size === 1 ? '' : 's'}.` +
                (skipped > 0
                    ? `\n-# ${skipped} skipped — older than 14 days or not found (Discord can't bulk-delete those).`
                    : ''),
            ephemeral: false,
        })
    },
}
