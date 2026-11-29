// /remind — personal reminders, delivered by DM (or in the channel if DMs are
// closed). Stored in Mongo, so they survive restarts. Per-user only.
const { SlashCommandBuilder } = require('discord.js')
const Reminder = require('../../models/Reminder')
const { parseDuration, formatDuration } = require('../../utils/durations')
const { replySuccess, replyError, replyAction } = require('../../utils/embeds')

const MAX_PER_USER = 25
const MIN_MS = 60_000
const MAX_MS = 365 * 24 * 60 * 60 * 1000
const unix = (d) => Math.floor(new Date(d).getTime() / 1000)

module.exports = {
    data: new SlashCommandBuilder()
        .setName('remind')
        .setDescription('Set personal reminders')
        .addSubcommand((s) =>
            s
                .setName('me')
                .setDescription('Remind you about something later')
                .addStringOption((o) =>
                    o
                        .setName('in')
                        .setDescription('When, e.g. 10m, 2h, 1d12h')
                        .setMaxLength(20)
                        .setRequired(true)
                )
                .addStringOption((o) =>
                    o
                        .setName('what')
                        .setDescription('What to remind you about')
                        .setMaxLength(500)
                        .setRequired(true)
                )
        )
        .addSubcommand((s) =>
            s.setName('list').setDescription('Show your upcoming reminders')
        )
        .addSubcommand((s) =>
            s
                .setName('cancel')
                .setDescription('Cancel one of your reminders')
                .addIntegerOption((o) =>
                    o
                        .setName('number')
                        .setDescription('The number from /remind list')
                        .setMinValue(1)
                        .setRequired(true)
                )
        ),

    async execute(interaction) {
        const sub = interaction.options.getSubcommand()
        const userId = interaction.user.id

        if (sub === 'me') {
            let ms
            try {
                ms = parseDuration(interaction.options.getString('in'))
            } catch (err) {
                return replyError(interaction, err.message)
            }
            if (!ms || ms < MIN_MS || ms > MAX_MS) {
                return replyError(
                    interaction,
                    'Pick a time between **1 minute** and **1 year**, e.g. `10m`, `2h`, `1d12h`.'
                )
            }
            if ((await Reminder.countDocuments({ userId })) >= MAX_PER_USER) {
                return replyError(
                    interaction,
                    `You already have **${MAX_PER_USER}** reminders. Cancel one with \`/remind cancel\`.`
                )
            }
            const remindAt = new Date(Date.now() + ms)
            await Reminder.create({
                userId,
                guildId: interaction.guildId ?? null,
                channelId: interaction.channelId ?? null,
                text: interaction.options.getString('what'),
                remindAt,
            })
            return replySuccess(
                interaction,
                `I'll remind you <t:${unix(remindAt)}:R> (${formatDuration(ms)} from now). I'll DM you — or ping you here if your DMs are closed.`
            )
        }

        const mine = await Reminder.find({ userId })
            .sort({ remindAt: 1 })
            .lean()

        if (sub === 'list') {
            if (!mine.length)
                return replySuccess(
                    interaction,
                    'No reminders set. Add one with `/remind me`.'
                )
            return replyAction(interaction, {
                color: 'info',
                title: '⏰ Your reminders',
                description: mine
                    .map(
                        (r, i) =>
                            `**${i + 1}.** <t:${unix(r.remindAt)}:R> — ${r.text.slice(0, 90)}${r.text.length > 90 ? '…' : ''}`
                    )
                    .join('\n'),
                footerText: `${mine.length}/${MAX_PER_USER} · cancel with /remind cancel`,
            })
        }

        // cancel
        const n = interaction.options.getInteger('number')
        const target = mine[n - 1]
        if (!target)
            return replyError(
                interaction,
                `You don't have reminder **#${n}**. Check \`/remind list\`.`
            )
        await Reminder.deleteOne({ _id: target._id, userId })
        return replySuccess(
            interaction,
            `Cancelled: ${target.text.slice(0, 200)}`
        )
    },
}
