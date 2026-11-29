const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')

const warnings = require('../../models/warnings')
const { replyError, replyInfo, replyAction } = require('../../utils/embeds')

const PAGE_SIZE = 5

module.exports = {
    data: new SlashCommandBuilder()
        .setName('warnings')
        .setDescription('Get warnings of user')
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .addUserOption((option) =>
            option
                .setName('user')
                .setDescription('The user to look up')
                .setRequired(true)
        )
        .addIntegerOption((option) =>
            option
                .setName('page')
                .setDescription('The page to display if there are more than 1')
                .setMinValue(2)
                .setMaxValue(20)
        ),

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ModerateMembers
            )
        ) {
            return replyError(
                interaction,
                'You need the `Timeout Members` permission to view warnings.'
            )
        }
        const user = interaction.options.getUser('user')
        const page = interaction.options.getInteger('page') ?? 1
        const filter = { userId: user.id, guildId: interaction.guild.id }

        const [total, rows] = await Promise.all([
            warnings.countDocuments(filter),
            warnings
                .find(filter)
                .sort({ _id: 1 })
                .skip((page - 1) * PAGE_SIZE)
                .limit(PAGE_SIZE)
                .lean(),
        ])

        if (!total)
            return replyInfo(interaction, `<@${user.id}> has no warnings.`, {
                ephemeral: false,
            })
        const pages = Math.ceil(total / PAGE_SIZE)
        if (!rows.length)
            return replyError(
                interaction,
                `There ${pages === 1 ? 'is only 1 page' : `are only ${pages} pages`}.`
            )

        await replyAction(interaction, {
            color: 'warn',
            title: `⚠️ Warnings — ${user.tag}`,
            description: `**${total}** warning${total === 1 ? '' : 's'} on record.`,
            fields: rows.map((w) => ({
                name: `\`${w._id}\``,
                value: `${w.warnReason}\n-# by <@${w.moderator}> · ${w.warnDate}`,
            })),
            thumbnailUrl: user.displayAvatarURL({ size: 128 }),
            footerText: pages > 1 ? `Page ${page}/${pages}` : undefined,
            ephemeral: false,
        })
    },
}
