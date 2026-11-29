const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError, replyAction } = require('../../utils/embeds')
// Case records power /history, /case and the persistent temp-ban scheduler.
const { createCase, setActiveCasesStatus } = require('../../utils/caseUtils')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('unban')
        .setDescription('Unban a member from the server.')
        .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
        .addStringOption((option) =>
            option
                .setName('user_id')
                .setDescription('The ID of the user to unban')
                .setRequired(true)
                .setMaxLength(25)
        )
        .addStringOption((option) =>
            option
                .setName('reason')
                .setDescription('Reason for unbanning the user')
                .setRequired(false)
                .setMaxLength(500)
        ),

    async execute(interaction) {
        // Accept a raw ID or a pasted <@mention>.
        const userId = interaction.options
            .getString('user_id')
            .replace(/[<@!>\s]/g, '')
        const reason =
            interaction.options.getString('reason') || 'No reason provided.'
        const { guild } = interaction

        if (
            !interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers)
        ) {
            return replyError(
                interaction,
                'You need the `Ban Members` permission to unban members.'
            )
        }
        if (!guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) {
            return replyError(
                interaction,
                'I am missing the `Ban Members` permission.'
            )
        }
        if (!/^\d{17,20}$/.test(userId)) {
            return replyError(
                interaction,
                `\`${userId.slice(0, 25)}\` is not a valid user ID.`
            )
        }

        let user
        try {
            user = await guild.members.unban(
                userId,
                `${reason} (by ${interaction.user.tag})`.slice(0, 512)
            )
        } catch (error) {
            if (error?.code === 10026)
                return replyError(interaction, `\`${userId}\` is not banned.`)
            console.error('[unban] Failed:', error)
            return replyError(
                interaction,
                `Failed to unban \`${userId}\`: ${error.message}`
            )
        }

        // Mark active ban cases removed so the scheduler won't "expire" them later.
        const caseRow = await setActiveCasesStatus(
            guild.id,
            userId,
            'ban',
            'removed'
        )
            .then(() =>
                createCase({
                    guildId: guild.id,
                    userId,
                    moderatorId: interaction.user.id,
                    type: 'unban',
                    reason,
                })
            )
            .catch((err) =>
                console.error('[unban] createCase failed:', err.message)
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
            title: '🔓 Member unbanned',
            description: `**${user?.tag ?? 'Unknown user'}** (\`${userId}\`) was unbanned.`,
            fields,
            thumbnailUrl: user?.displayAvatarURL({ size: 128 }),
            ephemeral: false,
        })
    },
}
