const { SlashCommandBuilder, PermissionFlagsBits, time } = require('discord.js')
const { Types } = require('mongoose')

const warnings = require('../../models/warnings')
const {
    replyError,
    replyWarn,
    replyAction,
    buildContainer,
} = require('../../utils/embeds')
// Also writes a Case record so /history and /case work for warns.
const { createCase } = require('../../utils/caseUtils')
const { checkTarget } = require('../../functions/caseService')

module.exports = {
    data: new SlashCommandBuilder()
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
        .setName('warn')
        .setDescription('Warn a user or remove a warn')
        .addSubcommand((subcommand) =>
            subcommand
                .setName('add')
                .setDescription('Warn a user')
                .addUserOption((option) => {
                    return option
                        .setName('user')
                        .setDescription('The user to warn')
                        .setRequired(true)
                })
                .addStringOption((option) => {
                    return option
                        .setName('reason')
                        .setDescription('The reason for the warn')
                        .setRequired(true)
                        .setMaxLength(500)
                })
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('remove')
                .setDescription('Remove a warn from a user')
                .addStringOption((option) => {
                    return option
                        .setName('warn_id')
                        .setDescription('The id of the warn to remove')
                        .setRequired(true)
                        .setMinLength(24)
                        .setMaxLength(24)
                })
        ),

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ModerateMembers
            )
        ) {
            return replyError(
                interaction,
                'You need the `Timeout Members` permission to manage warnings.'
            )
        }
        const { options, guild } = interaction

        if (options.getSubcommand() === 'add') {
            const user = options.getUser('user')
            const reason = options.getString('reason')

            if (user.bot)
                return replyError(interaction, "Bots can't be warned.")
            const member = await guild.members.fetch(user.id).catch(() => null)
            const denied = checkTarget(interaction, member, 'warn')
            if (denied) return replyError(interaction, denied)

            let warnDoc
            let caseRow
            try {
                ;[warnDoc, caseRow] = await Promise.all([
                    warnings.create({
                        _id: new Types.ObjectId(),
                        guildId: guild.id,
                        userId: user.id,
                        warnReason: reason,
                        moderator: interaction.user.id,
                        warnDate: time(),
                    }),
                    createCase({
                        guildId: guild.id,
                        userId: user.id,
                        moderatorId: interaction.user.id,
                        type: 'warn',
                        reason,
                    }),
                ])
            } catch (error) {
                console.error('[warn] save failed:', error)
                return replyError(
                    interaction,
                    'Could not save the warning. Please try again.'
                )
            }

            await replyAction(interaction, {
                color: 'warn',
                title: '⚠️ Member warned',
                description: `<@${user.id}> (\`${user.id}\`) was warned.`,
                fields: [
                    {
                        name: 'Moderator',
                        value: `<@${interaction.user.id}>`,
                        inline: true,
                    },
                    {
                        name: 'Case',
                        value: `**#${caseRow.caseNumber}**`,
                        inline: true,
                    },
                    { name: 'Reason', value: reason },
                ],
                thumbnailUrl: user.displayAvatarURL({ size: 128 }),
                footerText: `Warn ID: ${warnDoc._id}`,
                ephemeral: false,
            })

            const { containers, flags } = buildContainer({
                color: 'warn',
                title: `⚠️ You were warned in ${guild.name}`,
                fields: [{ name: 'Reason', value: reason }],
            })
            await user
                .send({ components: containers, flags })
                .catch(() =>
                    replyWarn(
                        interaction,
                        `<@${user.id}> has DMs closed, so they weren't notified.`
                    ).catch(() => {})
                )
            return
        }

        // remove
        const warnId = options.getString('warn_id')
        if (!Types.ObjectId.isValid(warnId)) {
            return replyError(
                interaction,
                `\`${warnId}\` is not a valid warn ID.`
            )
        }
        const removed = await warnings.findOneAndDelete({
            _id: warnId,
            guildId: guild.id,
        })
        if (!removed) {
            return replyError(
                interaction,
                `No warn with ID \`${warnId}\` was found in this server.`
            )
        }

        return replyAction(interaction, {
            color: 'success',
            title: '🗑️ Warn removed',
            description: `Removed warn \`${warnId}\` from <@${removed.userId}>.`,
            fields: [
                { name: 'Reason was', value: removed.warnReason || 'None' },
            ],
            ephemeral: false,
        })
    },
}
