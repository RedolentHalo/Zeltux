const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError, replyAction } = require('../../utils/embeds')
const { createCase } = require('../../utils/caseUtils')
const { checkTarget } = require('../../functions/caseService')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('kick')
        .setDescription('Kick a member from the server.')
        .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
        .addUserOption((option) =>
            option
                .setName('user')
                .setDescription('The user to kick')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('reason')
                .setDescription('Reason for kicking the user')
                .setRequired(false)
                .setMaxLength(500)
        ),

    async execute(interaction) {
        const user = interaction.options.getUser('user')
        const reason =
            interaction.options.getString('reason') || 'No reason provided.'
        const { guild } = interaction

        if (
            !interaction.memberPermissions?.has(PermissionFlagsBits.KickMembers)
        ) {
            return replyError(
                interaction,
                'You need the `Kick Members` permission to kick members.'
            )
        }
        if (
            !guild.members.me.permissions.has(PermissionFlagsBits.KickMembers)
        ) {
            return replyError(
                interaction,
                'I am missing the `Kick Members` permission.'
            )
        }

        const member = await guild.members.fetch(user.id).catch(() => null)
        if (!member)
            return replyError(interaction, 'That user is not in this server.')
        const denied = checkTarget(interaction, member, 'kick', member.kickable)
        if (denied) return replyError(interaction, denied)

        try {
            await member.kick(
                `${reason} (by ${interaction.user.tag})`.slice(0, 512)
            )
        } catch (error) {
            console.error('[kick] Failed to kick:', error)
            return replyError(
                interaction,
                `Failed to kick <@${user.id}>: ${error.message}`
            )
        }

        const caseRow = await createCase({
            guildId: guild.id,
            userId: user.id,
            moderatorId: interaction.user.id,
            type: 'kick',
            reason,
        }).catch((err) =>
            console.error('[kick] createCase failed:', err.message)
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
            color: 'error',
            title: '👢 Member kicked',
            description: `**${user.tag}** (\`${user.id}\`) was kicked.`,
            fields,
            thumbnailUrl: user.displayAvatarURL({ size: 128 }),
            ephemeral: false,
        })
    },
}
