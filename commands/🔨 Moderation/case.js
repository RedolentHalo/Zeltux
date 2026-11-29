// commands/🔨 Moderation/case.js
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const {
    getCaseByNumber,
    hideCase,
    createCase,
    metaFor,
    formatDuration,
} = require('../../functions/caseService')
const { replyAction, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('case')
        .setDescription('View or delete a single moderation case')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addSubcommand((sub) =>
            sub
                .setName('view')
                .setDescription('View a case by its number')
                .addIntegerOption((o) =>
                    o
                        .setName('number')
                        .setDescription('Case number')
                        .setRequired(true)
                        .setMinValue(1)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('delete')
                .setDescription(
                    'Hide a case from /history (Manage Server only)'
                )
                .addIntegerOption((o) =>
                    o
                        .setName('number')
                        .setDescription('Case number')
                        .setRequired(true)
                        .setMinValue(1)
                )
                .addStringOption((o) =>
                    o
                        .setName('reason')
                        .setDescription('Why this case is being hidden')
                        .setMaxLength(500)
                )
        ),

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ModerateMembers
            )
        ) {
            return replyError(
                interaction,
                'You need the `Timeout Members` permission to view cases.'
            )
        }
        const sub = interaction.options.getSubcommand()
        const number = interaction.options.getInteger('number')
        const caseRow = await getCaseByNumber(interaction.guildId, number)

        if (!caseRow || caseRow.hidden) {
            return replyError(interaction, `Case #${number} not found.`)
        }

        if (sub === 'view') {
            const meta = metaFor(caseRow.type)
            const createdT = Math.floor(
                new Date(caseRow.createdAt).getTime() / 1000
            )
            const fields = [
                {
                    name: 'Status',
                    value: `**${caseRow.status === 'active' ? 'Active' : caseRow.status === 'expired' ? 'Expired' : 'Removed'}**`,
                    inline: true,
                },
                { name: 'User', value: `<@${caseRow.userId}>`, inline: true },
                {
                    name: 'Staff',
                    value: `<@${caseRow.moderatorId}>`,
                    inline: true,
                },
                { name: 'Created', value: `<t:${createdT}:R>`, inline: true },
            ]
            if (caseRow.durationMs)
                fields.push({
                    name: 'Duration',
                    value: formatDuration(caseRow.durationMs),
                    inline: true,
                })
            if (caseRow.expiresAt) {
                fields.push({
                    name: 'Expires',
                    value: `<t:${Math.floor(new Date(caseRow.expiresAt).getTime() / 1000)}:R>`,
                    inline: true,
                })
            }
            if (caseRow.reason)
                fields.push({ name: 'Reason', value: caseRow.reason })

            return replyAction(interaction, {
                color: meta.color,
                title: `📁 Case #${caseRow.caseNumber} — ${meta.label}`,
                fields,
                footerText: `User ID: ${caseRow.userId}`,
            })
        }

        if (sub === 'delete') {
            if (
                !interaction.member.permissions.has(
                    PermissionFlagsBits.ManageGuild
                )
            ) {
                return replyError(
                    interaction,
                    'You need the **Manage Server** permission to delete cases.'
                )
            }
            // caseRow was looked up guild-scoped above, so its _id belongs to this guild.
            await hideCase(caseRow._id)
            const reason = interaction.options.getString('reason')
            const note = await createCase({
                guildId: interaction.guildId,
                userId: caseRow.userId,
                moderatorId: interaction.user.id,
                type: 'note',
                reason: `Deleted Case #${caseRow.caseNumber} (${caseRow.type})${reason ? `: ${reason}` : ''}`,
            })
            return replyAction(interaction, {
                color: 'neutral',
                title: `🗑️ Case #${caseRow.caseNumber} hidden`,
                description: `No longer shown in \`/history\`. Audit note recorded as **Case #${note.caseNumber}**.`,
            })
        }
    },
}
