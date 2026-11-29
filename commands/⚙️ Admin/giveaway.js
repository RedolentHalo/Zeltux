// commands/⚙️ Admin/giveaway.js
//
// Modern button-based giveaway admin command.
//
// Subcommands:
//   start   — prize (required), duration (required, e.g. "1h" / "30m" / "7d" / "1d12h"),
//             winners (optional, default 1), role (optional, required to join),
//             description (optional), thumbnail (optional URL)
//   end     — message_id (required) — end early, pick winners
//   reroll  — message_id (required) — re-pick winners for an ended giveaway
//   cancel  — message_id (required) — cancel without winners
//   list    — list all active giveaways in the server
//
// Command replies and the giveaway message itself are Components V2
// containers (see functions/startGiveaway.js).

const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const startGiveaway = require('../../functions/startGiveaway')
const endGiveaway = require('../../functions/endGiveaway')
const rerollGiveaway = require('../../functions/rerollGiveaway')
const listGiveaways = require('../../functions/listGiveaway')
const cancelGiveaway = require('../../functions/cancelGiveaway')
const { replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('giveaway')
        .setDescription('Manage giveaways (button-based)')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setDMPermission(false)
        .addSubcommand((sub) =>
            sub
                .setName('start')
                .setDescription('Start a new giveaway with a Join button')
                .addStringOption((option) =>
                    option
                        .setName('prize')
                        .setDescription('The prize to give away')
                        .setRequired(true)
                        .setMaxLength(200)
                )
                .addStringOption((option) =>
                    option
                        .setName('duration')
                        .setDescription(
                            'How long the giveaway runs. Examples: 30s, 5m, 2h, 7d, 1d12h'
                        )
                        .setRequired(true)
                        .setMaxLength(32)
                )
                .addIntegerOption((option) =>
                    option
                        .setName('winners')
                        .setDescription('Number of winners (default 1)')
                        .setMinValue(1)
                        .setMaxValue(50)
                        .setRequired(false)
                )
                .addRoleOption((option) =>
                    option
                        .setName('role')
                        .setDescription(
                            'Optional: role required to join the giveaway'
                        )
                        .setRequired(false)
                )
                .addStringOption((option) =>
                    option
                        .setName('description')
                        .setDescription(
                            'Optional: extra details / rules shown on the giveaway embed'
                        )
                        .setRequired(false)
                        .setMaxLength(1000)
                )
                .addStringOption((option) =>
                    option
                        .setName('thumbnail')
                        .setDescription(
                            'Optional: image URL for the embed thumbnail (the prize image)'
                        )
                        .setRequired(false)
                        .setMaxLength(500)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('end')
                .setDescription('End a giveaway early and pick winners')
                .addStringOption((option) =>
                    option
                        .setName('message_id')
                        .setMinLength(17)
                        .setMaxLength(20)
                        .setDescription('The message ID of the giveaway to end')
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('reroll')
                .setDescription('Re-pick winners for an ended giveaway')
                .addStringOption((option) =>
                    option
                        .setName('message_id')
                        .setMinLength(17)
                        .setMaxLength(20)
                        .setDescription(
                            'The message ID of the giveaway to reroll'
                        )
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('cancel')
                .setDescription('Cancel a giveaway without picking winners')
                .addStringOption((option) =>
                    option
                        .setName('message_id')
                        .setMinLength(17)
                        .setMaxLength(20)
                        .setDescription(
                            'The message ID of the giveaway to cancel'
                        )
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('list')
                .setDescription('List all active giveaways in this server')
        ),

    async execute(interaction) {
        // Administrator gate — applies to all subcommands
        if (!interaction.inGuild()) {
            return replyError(
                interaction,
                'Giveaways only work inside a server.'
            )
        }
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.Administrator
            )
        ) {
            return replyError(
                interaction,
                'You need the `Administrator` permission to manage giveaways.'
            )
        }

        const sub = interaction.options.getSubcommand()

        switch (sub) {
            case 'start':
                return startGiveaway(interaction)
            case 'end':
                return endGiveaway(interaction)
            case 'reroll':
                return rerollGiveaway(interaction)
            case 'cancel':
                return cancelGiveaway(interaction)
            case 'list':
                return listGiveaways(interaction)
            default:
                return replyError(interaction, `Unknown subcommand \`${sub}\`.`)
        }
    },
}
