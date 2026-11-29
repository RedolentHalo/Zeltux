const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError, replyAction } = require('../../utils/embeds')
const { createCase, setActiveCasesStatus } = require('../../utils/caseUtils')
const { parseDuration, formatDuration } = require('../../utils/durations')
const { scheduleCaseExpiry } = require('../../functions/moderationScheduler')
const { checkTarget } = require('../../functions/caseService')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ban')
        .setDescription('Ban a member from the server.')
        .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
        .addUserOption((option) =>
            option
                .setName('user')
                .setDescription('The user to ban')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('reason')
                .setDescription('Reason for banning the user')
                .setRequired(false)
                .setMaxLength(500)
        )
        .addStringOption((option) =>
            option
                .setName('duration')
                .setDescription(
                    'Duration for temporary ban (e.g., "2d1h30m" or "perm")'
                )
                .setRequired(false)
                .setMaxLength(50)
        ),

    async execute(interaction) {
        const user = interaction.options.getUser('user')
        const reason =
            interaction.options.getString('reason') || 'No reason provided.'
        const durationInput = interaction.options.getString('duration')
        const { guild } = interaction

        if (
            !interaction.memberPermissions?.has(PermissionFlagsBits.BanMembers)
        ) {
            return replyError(
                interaction,
                'You need the `Ban Members` permission to ban members.'
            )
        }
        if (!guild.members.me.permissions.has(PermissionFlagsBits.BanMembers)) {
            return replyError(
                interaction,
                'I am missing the `Ban Members` permission.'
            )
        }

        // Hierarchy checks only apply when the target is still a member.
        const member = await guild.members.fetch(user.id).catch(() => null)
        const denied = checkTarget(
            interaction,
            member,
            'ban',
            member?.bannable ?? true
        )
        if (denied) return replyError(interaction, denied)

        let durationInMs = null
        if (durationInput) {
            try {
                // parseDuration returns null for "perm"/"forever".
                durationInMs = parseDuration(durationInput)
            } catch (error) {
                return replyError(interaction, error.message)
            }
        }

        try {
            await guild.members.ban(user.id, {
                reason: `${reason} (by ${interaction.user.tag})`.slice(0, 512),
            })
        } catch (error) {
            console.error('[ban] Failed to ban:', error)
            return replyError(
                interaction,
                `Failed to ban <@${user.id}>: ${error.message}`
            )
        }

        // A new ban supersedes older ones: without this, an earlier temp-ban's
        // timer would lift this (possibly permanent) ban when it expired.
        let caseRow = null
        try {
            await setActiveCasesStatus(guild.id, user.id, 'ban', 'removed')
            caseRow = await createCase({
                guildId: guild.id,
                userId: user.id,
                moderatorId: interaction.user.id,
                type: 'ban',
                reason,
                durationMs: durationInMs,
            })
        } catch (error) {
            console.error('[ban] createCase failed:', error.message)
        }

        if (caseRow) scheduleCaseExpiry(interaction.client, caseRow)

        const fields = [
            {
                name: 'Moderator',
                value: `<@${interaction.user.id}>`,
                inline: true,
            },
            {
                name: 'Duration',
                value: `**${formatDuration(durationInMs)}**`,
                inline: true,
            },
        ]
        if (caseRow)
            fields.push({
                name: 'Case',
                value: `**#${caseRow.caseNumber}**`,
                inline: true,
            })
        if (durationInMs) {
            fields.push({
                name: 'Unban',
                value: `<t:${Math.floor((Date.now() + durationInMs) / 1000)}:R>`,
                inline: true,
            })
        }
        fields.push({ name: 'Reason', value: reason })
        if (durationInMs && !caseRow) {
            fields.push({
                name: '⚠️ Warning',
                value: 'The case could not be saved, so this ban will **not** be lifted automatically.',
            })
        }

        await replyAction(interaction, {
            color: 'error',
            title: '🔨 Member banned',
            description: `**${user.tag}** (\`${user.id}\`) was banned.`,
            fields,
            thumbnailUrl: user.displayAvatarURL({ size: 128 }),
            ephemeral: false,
        })
    },
}
