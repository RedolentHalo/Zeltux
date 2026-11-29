const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError, replyWarn, replyAction } = require('../../utils/embeds')
const { createCase, setActiveCasesStatus } = require('../../utils/caseUtils')
const { checkTarget } = require('../../functions/caseService')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('untimeout')
        .setDescription('Remove the timeout from a member.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((option) =>
            option
                .setName('user')
                .setDescription('The user to remove timeout from')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('reason')
                .setDescription('Reason for removing the timeout')
                .setRequired(false)
                .setMaxLength(500)
        ),

    async execute(interaction) {
        const user = interaction.options.getUser('user')
        const reason =
            interaction.options.getString('reason') || 'No reason provided.'
        const { guild } = interaction

        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ModerateMembers
            )
        ) {
            return replyError(
                interaction,
                'You need the `Timeout Members` permission to remove timeouts.'
            )
        }
        if (
            !guild.members.me.permissions.has(
                PermissionFlagsBits.ModerateMembers
            )
        ) {
            return replyError(
                interaction,
                'I am missing the `Timeout Members` permission.'
            )
        }

        const member = await guild.members.fetch(user.id).catch(() => null)
        if (!member)
            return replyError(interaction, 'That user is not in this server.')
        if (!member.isCommunicationDisabled()) {
            return replyWarn(interaction, `<@${user.id}> is not timed out.`)
        }
        const denied = checkTarget(
            interaction,
            member,
            'untimeout',
            member.moderatable
        )
        if (denied) return replyError(interaction, denied)

        try {
            await member.timeout(
                null,
                `${reason} (by ${interaction.user.tag})`.slice(0, 512)
            )
        } catch (error) {
            console.error('[untimeout] Failed:', error)
            return replyError(
                interaction,
                `Failed to remove the timeout: ${error.message}`
            )
        }

        const caseRow = await setActiveCasesStatus(
            guild.id,
            user.id,
            'mute',
            'removed'
        )
            .then(() =>
                createCase({
                    guildId: guild.id,
                    userId: user.id,
                    moderatorId: interaction.user.id,
                    type: 'unmute',
                    reason,
                })
            )
            .catch((err) =>
                console.error('[untimeout] createCase failed:', err.message)
            )

        const fields = [
            {
                name: 'Moderator',
                value: `<@${interaction.user.id}>`,
                inline: true,
            },
        ]
        if (caseRow)
            fields.push({
                name: 'Case',
                value: `**#${caseRow.caseNumber}**`,
                inline: true,
            })
        fields.push({ name: 'Reason', value: reason })

        await replyAction(interaction, {
            color: 'success',
            title: '🔊 Timeout removed',
            description: `<@${user.id}> (\`${user.id}\`) can talk again.`,
            fields,
            thumbnailUrl: user.displayAvatarURL({ size: 128 }),
            ephemeral: false,
        })
    },
}
