// commands/🔨 Moderation/history.js
// Unified punishment history across all case types (warn/mute/kick/ban/unmute/unban/note).

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const {
    listCases,
    metaFor,
    formatDuration,
} = require('../../functions/caseService')
const { formatDurationCompact } = require('../../utils/durations')
const { replyAction, replyInfo, replyError } = require('../../utils/embeds')

const HISTORY_PAGE_SIZE = 8
const HISTORY_TYPES = [
    'all',
    'warn',
    'mute',
    'kick',
    'ban',
    'unmute',
    'unban',
    'note',
]

module.exports = {
    data: new SlashCommandBuilder()
        .setName('history')
        .setDescription(
            "View a member's full moderation history (a.k.a. punishments)"
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((o) =>
            o
                .setName('user')
                .setDescription('The member to look up (defaults to you)')
        )
        .addStringOption((o) =>
            o
                .setName('type')
                .setDescription('Filter by punishment type')
                .addChoices(
                    ...HISTORY_TYPES.filter((t) => t !== 'all').map((t) => ({
                        name: t,
                        value: t,
                    }))
                )
        )
        .addIntegerOption((o) =>
            o
                .setName('page')
                .setDescription('Page number (starts at 1)')
                .setMinValue(1)
        ),

    async execute(interaction) {
        const user = interaction.options.getUser('user') ?? interaction.user
        const type = interaction.options.getString('type') ?? 'all'
        const pageRequested = interaction.options.getInteger('page') ?? 1

        if (
            user.id !== interaction.user.id &&
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ModerateMembers
            )
        ) {
            return replyError(
                interaction,
                "You need the Moderate Members permission to look up someone else's history."
            ).catch(() => {})
        }

        const page = Math.max(1, pageRequested) - 1
        const { rows, total } = await listCases({
            guildId: interaction.guildId,
            userId: user.id,
            type,
            limit: HISTORY_PAGE_SIZE,
            offset: page * HISTORY_PAGE_SIZE,
        })

        if (!total) {
            return replyInfo(
                interaction,
                `No records found for ${user.username}.`
            )
        }

        const totalPages = Math.ceil(total / HISTORY_PAGE_SIZE)
        if (!rows.length) {
            return replyError(
                interaction,
                `There ${totalPages === 1 ? 'is only 1 page' : `are only ${totalPages} pages`}.`
            )
        }
        const lines = rows.map((c) => {
            const meta = metaFor(c.type)
            const status =
                c.status === 'active'
                    ? 'Active'
                    : c.status === 'expired'
                      ? 'Expired'
                      : 'Removed'
            const reason = (c.reason || 'No reason provided')
                .replace(/[\r\n]+/g, ' ')
                .slice(0, 150)
            const duration = c.durationMs
                ? ` (${formatDurationCompact(c.durationMs)})`
                : ''
            const expiry = c.expiresAt
                ? ` - expires <t:${Math.floor(new Date(c.expiresAt).getTime() / 1000)}:R>`
                : ''
            return [
                `**#${c.caseNumber}** | **${meta.label}${duration}** | <t:${Math.floor(new Date(c.createdAt).getTime() / 1000)}:R>`,
                `> **Status:** ${status}`,
                `> **Reason:** ${reason}`,
                `> **Staff:** <@${c.moderatorId}>${expiry}`,
            ].join('\n')
        })

        return replyAction(interaction, {
            color: 'info',
            title: `📋 History — ${user.username}`,
            description: lines.join('\n\n'),
            footerText: `${total} record${total === 1 ? '' : 's'} · Page ${page + 1}/${totalPages} · User ID: ${user.id}`,
            thumbnailUrl: user.displayAvatarURL({ size: 128 }),
            ephemeral: user.id !== interaction.user.id,
        })
    },
}
