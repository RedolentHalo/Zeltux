const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError, replyAction } = require('../../utils/embeds')
const { createCase, setActiveCasesStatus } = require('../../utils/caseUtils')
const { parseDuration, formatDuration } = require('../../utils/durations')
const { checkTarget } = require('../../functions/caseService')

const MIN_MS = 5_000
const MAX_MS = 28 * 86_400_000 // Discord's timeout cap

module.exports = {
    data: new SlashCommandBuilder()
        .setName('timeout')
        .setDescription('Put a member in timeout for a specified duration.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((option) =>
            option
                .setName('user')
                .setDescription('The user to timeout')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('duration')
                .setDescription(
                    'Duration for the timeout (e.g., 2d1h30m40s, max 28d)'
                )
                .setRequired(true)
                .setMaxLength(50)
        )
        .addStringOption((option) =>
            option
                .setName('reason')
                .setDescription('Reason for the timeout')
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
                'You need the `Timeout Members` permission to timeout members.'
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

        let durationInMs
        try {
            durationInMs = parseDuration(
                interaction.options.getString('duration')
            )
        } catch (error) {
            return replyError(interaction, error.message)
        }
        if (!durationInMs || durationInMs < MIN_MS || durationInMs > MAX_MS) {
            return replyError(
                interaction,
                'Timeout duration must be between **5 seconds** and **28 days**.'
            )
        }

        const member = await guild.members.fetch(user.id).catch(() => null)
        if (!member)
            return replyError(interaction, 'That user is not in this server.')
        // moderatable is false for administrators (Discord can't time them out).
        const denied = checkTarget(
            interaction,
            member,
            'timeout',
            member.moderatable
        )
        if (denied) return replyError(interaction, denied)

        try {
            await member.timeout(
                durationInMs,
                `${reason} (by ${interaction.user.tag})`.slice(0, 512)
            )
        } catch (error) {
            console.error('[timeout] Failed to timeout:', error)
            return replyError(
                interaction,
                `Failed to timeout <@${user.id}>: ${error.message}`
            )
        }

        // A new timeout replaces any running one.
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
                    type: 'mute',
                    reason,
                    durationMs: durationInMs,
                })
            )
            .catch((err) =>
                console.error('[timeout] createCase failed:', err.message)
            )

        const fields = [
            {
                name: 'Duration',
                value: `**${formatDuration(durationInMs)}**`,
                inline: true,
            },
            {
                name: 'Ends',
                value: `<t:${Math.floor((Date.now() + durationInMs) / 1000)}:R>`,
                inline: true,
            },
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
            color: 'warn',
            title: '⏳ Member timed out',
            description: `<@${user.id}> (\`${user.id}\`) was timed out.`,
            fields,
            thumbnailUrl: user.displayAvatarURL({ size: 128 }),
            ephemeral: false,
        })
    },
}
