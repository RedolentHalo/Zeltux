const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
} = require('discord.js')
const { replyAction, replyError } = require('../../utils/embeds')
const ServerLog = require('../../models/serverlogs')
const { invalidateLogSettings } = require('../../functions/logChannel')

const CATEGORIES = [
    { name: 'Messages', value: 'messages' },
    { name: 'Nicknames', value: 'nicknames' },
    { name: 'Member Events', value: 'memberEvents' },
    { name: 'Channel Events', value: 'channelEvents' },
    { name: 'Role Events', value: 'roleEvents' },
    { name: 'Voice Events', value: 'voiceEvents' },
    { name: 'Thread Events', value: 'threadEvents' },
    { name: 'Boosts', value: 'boosts' },
]
const labelOf = (key) => CATEGORIES.find((c) => c.value === key)?.name ?? key

module.exports = {
    data: new SlashCommandBuilder()
        .setName('serverlogs')
        .setDescription('Manage server log settings')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setDMPermission(false)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('setchannel')
                .setDescription('Set the log channel')
                .addChannelOption((option) =>
                    option
                        .setName('channel')
                        .setDescription('The channel to send logs to')
                        .setRequired(true)
                        .addChannelTypes(
                            ChannelType.GuildText,
                            ChannelType.GuildAnnouncement
                        )
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('toggle')
                .setDescription('Toggle a log category on or off')
                .addStringOption((option) =>
                    option
                        .setName('category')
                        .setDescription('The log category to toggle')
                        .setRequired(true)
                        .addChoices(...CATEGORIES)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('status')
                .setDescription('View the current logging settings')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('reset')
                .setDescription('Reset all logging settings')
        ),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return replyError(
                interaction,
                'Server logs can only be configured in a server.'
            )
        }
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.Administrator
            )
        ) {
            return replyError(
                interaction,
                'You need the `Administrator` permission to manage server logs.'
            )
        }
        const subcommand = interaction.options.getSubcommand()
        const guildId = interaction.guildId
        // Upserts keep one doc per guild without a read-modify-save race.
        const upsert = { upsert: true, new: true, setDefaultsOnInsert: true }

        if (subcommand === 'setchannel') {
            const channel = interaction.options.getChannel('channel')
            const me = interaction.guild.members.me
            const perms = me ? channel.permissionsFor(me) : null
            if (
                !perms?.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                ])
            ) {
                return replyError(
                    interaction,
                    `I can't post in ${channel}. Give me **View Channel** and **Send Messages** there first.`
                )
            }
            await ServerLog.findOneAndUpdate(
                { guildId },
                { $set: { logChannel: channel.id } },
                upsert
            )
            invalidateLogSettings(guildId)
            return replyAction(interaction, {
                color: 'success',
                title: '📜 Log channel set',
                description: `Logs will be posted in ${channel}.\nEnable categories with \`/serverlogs toggle\`.`,
                ephemeral: false,
            })
        }

        if (subcommand === 'toggle') {
            const category = interaction.options.getString('category')
            const path = `categories.${category}`
            // Atomic flip (aggregation-pipeline update) — no lost toggles.
            const doc = await ServerLog.findOneAndUpdate(
                { guildId },
                [
                    {
                        $set: {
                            [path]: {
                                $not: [{ $ifNull: [`$${path}`, false] }],
                            },
                        },
                    },
                ],
                { upsert: true, new: true }
            ).lean()
            invalidateLogSettings(guildId)
            const on = Boolean(doc?.categories?.[category])
            return replyAction(interaction, {
                color: on ? 'success' : 'error',
                title: `${on ? '🟢' : '🔴'} ${labelOf(category)} logging ${on ? 'enabled' : 'disabled'}`,
                description: doc?.logChannel
                    ? `Logging to <#${doc.logChannel}>.`
                    : 'No log channel set yet — use `/serverlogs setchannel`.',
                ephemeral: false,
            })
        }

        if (subcommand === 'status') {
            const doc = await ServerLog.findOne({ guildId }).lean()
            const lines = CATEGORIES.map(
                (c) => `${doc?.categories?.[c.value] ? '🟢' : '🔴'} ${c.name}`
            ).join('\n')
            return replyAction(interaction, {
                color: 'info',
                title: '📜 Server logs',
                fields: [
                    {
                        name: 'Channel',
                        value: doc?.logChannel
                            ? `<#${doc.logChannel}>`
                            : '*Not set*',
                    },
                    { name: 'Categories', value: lines },
                ],
                ephemeral: false,
            })
        }

        if (subcommand === 'reset') {
            const categories = Object.fromEntries(
                CATEGORIES.map((c) => [c.value, false])
            )
            await ServerLog.findOneAndUpdate(
                { guildId },
                { $set: { logChannel: null, categories } },
                upsert
            )
            invalidateLogSettings(guildId)
            return replyAction(interaction, {
                color: 'error',
                title: '🧹 Server logs reset',
                description: 'Log channel cleared and every category disabled.',
                ephemeral: false,
            })
        }
    },
}
