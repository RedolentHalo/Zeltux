const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
} = require('discord.js')
const {
    replyError,
    replySuccess,
    replyWarn,
    replyAction,
    buildContainer,
} = require('../../utils/embeds')
const Ticket = require('../../models/Ticket')
const TicketBan = require('../../models/TicketBan')
const TicketSettings = require('../../models/TicketSettings')
const TicketCategory = require('../../models/TicketCategory')
const closeTicket = require('../../functions/closeTicket')
const { isTicketStaff, ticketButtons, setTicketRow, findWelcomeMessage } =
    closeTicket

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ticket')
        .setDescription('Ticket management commands')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('close')
                .setDescription('Close a ticket')
                .addStringOption((option) =>
                    option
                        .setName('reason')
                        .setDescription('Reason for closing the ticket')
                        .setMaxLength(500)
                        .setRequired(false)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('transfer')
                .setDescription('Transfer a ticket to another staff member')
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to transfer the ticket to')
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('ban')
                .setDescription('Ban a user from creating tickets')
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to ban from tickets')
                        .setRequired(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('reason')
                        .setDescription('Reason for the ticket ban')
                        .setMaxLength(500)
                        .setRequired(false)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('unban')
                .setDescription('Unban a user from creating tickets')
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to unban from tickets')
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('add')
                .setDescription('Add a user to the ticket')
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to add to the ticket')
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('remove')
                .setDescription('Remove a user from the ticket')
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to remove from the ticket')
                        .setRequired(true)
                )
        ),

    async execute(interaction) {
        try {
            return await run(interaction)
        } catch (error) {
            if (!error.expected)
                console.error('[ticket] command failed:', error)
            return replyError(
                interaction,
                error.expected
                    ? error.message
                    : 'Something went wrong. Please try again.'
            ).catch(() => {})
        }
    },
}

const IN_TICKET = new Set(['close', 'transfer', 'add', 'remove'])

async function run(interaction) {
    const subcommand = interaction.options.getSubcommand()
    const settings = await TicketSettings.findOne({
        guildId: interaction.guildId,
    }).lean()
    if (!settings?.enabled) {
        return replyError(
            interaction,
            'The ticket system is not enabled in this server.'
        )
    }

    // Ticket-channel subcommands: identify the ticket by its DB doc, and let
    // the category's helper roles act on it too.
    let ticket = null
    let category = null
    if (IN_TICKET.has(subcommand)) {
        ticket = await Ticket.findOne({
            guildId: interaction.guildId,
            channelId: interaction.channelId,
            status: 'open',
        }).lean()
        if (!ticket)
            return replyError(
                interaction,
                'Use this inside an open ticket channel.'
            )
        category = await TicketCategory.findById(ticket.categoryId)
            .lean()
            .catch(() => null)
    }

    const staff = isTicketStaff(interaction.member, settings, category)
    const openerClosing =
        subcommand === 'close' && ticket?.userId === interaction.user.id
    if (!staff && !openerClosing) {
        return replyError(
            interaction,
            'Only ticket support staff can use this command.'
        )
    }

    switch (subcommand) {
        case 'close': {
            const reason =
                interaction.options.getString('reason') || 'No reason provided'
            await interaction.deferReply({ ephemeral: true })
            await closeTicket(interaction.channel, interaction.user, reason)
            return replySuccess(
                interaction,
                'Ticket closed. The transcript has been saved.'
            )
        }

        case 'transfer': {
            const target = interaction.options.getMember('user')
            if (!target)
                return replyError(
                    interaction,
                    'That user is not in this server.'
                )
            if (target.user.bot)
                return replyError(
                    interaction,
                    'Tickets can’t be transferred to a bot.'
                )
            if (!isTicketStaff(target, settings, category)) {
                return replyError(
                    interaction,
                    'You can only transfer tickets to support staff.'
                )
            }
            if (ticket.claimedBy === target.id) {
                return replyWarn(
                    interaction,
                    `<@${target.id}> already handles this ticket.`
                )
            }

            // Only the current claimer (or a ManageChannels admin) can hand it over.
            const isAdmin = interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageChannels
            )
            const updated = await Ticket.findOneAndUpdate(
                {
                    _id: ticket._id,
                    status: 'open',
                    ...(isAdmin
                        ? {}
                        : { claimedBy: { $in: [null, interaction.user.id] } }),
                },
                { $set: { claimedBy: target.id, claimedAt: new Date() } },
                { new: true }
            )
            if (!updated) {
                return replyError(
                    interaction,
                    `This ticket is claimed by <@${ticket.claimedBy}>. Only they (or an admin) can transfer it.`
                )
            }

            const welcome = await findWelcomeMessage(interaction.channel)
            await setTicketRow(
                welcome,
                ticketButtons(target.user.username)
            ).catch((err) =>
                console.error(
                    '[ticket] could not update claim button:',
                    err.message
                )
            )

            const transferOpts = {
                color: 'info',
                title: '🔄 Ticket transferred',
                description: `<@${target.id}> is now handling this ticket.`,
                fields: [
                    {
                        name: 'Ticket',
                        value: `\`${ticket.ticketId}\``,
                        inline: true,
                    },
                    {
                        name: 'From',
                        value: `<@${interaction.user.id}>`,
                        inline: true,
                    },
                    { name: 'To', value: `<@${target.id}>`, inline: true },
                ],
            }
            await replyAction(interaction, {
                ...transferOpts,
                ephemeral: false,
            })

            const logChannel = interaction.guild.channels.cache.get(
                settings.logChannelId
            )
            if (logChannel?.isTextBased()) {
                const { containers, flags } = buildContainer({
                    ...transferOpts,
                    description: `<#${interaction.channelId}> was transferred.`,
                })
                await logChannel
                    .send({
                        components: containers,
                        flags,
                        allowedMentions: { parse: [] },
                    })
                    .catch(() => {})
            }
            return
        }

        case 'ban': {
            const targetUser = interaction.options.getUser('user')
            const reason =
                interaction.options.getString('reason') || 'No reason provided'
            if (targetUser.id === interaction.user.id) {
                return replyError(interaction, 'You can’t ticket-ban yourself.')
            }

            // Upsert = no duplicate-key crash when two bans race.
            const result = await TicketBan.updateOne(
                { guildId: interaction.guildId, userId: targetUser.id },
                {
                    $setOnInsert: {
                        guildId: interaction.guildId,
                        userId: targetUser.id,
                        reason,
                        moderatorId: interaction.user.id,
                    },
                },
                { upsert: true }
            )
            if (!result.upsertedCount) {
                return replyWarn(
                    interaction,
                    `<@${targetUser.id}> is already banned from opening tickets.`
                )
            }

            return replyAction(interaction, {
                color: 'error',
                title: '🚫 Ticket ban',
                description: `<@${targetUser.id}> can no longer open tickets.`,
                fields: [
                    { name: 'Reason', value: reason },
                    {
                        name: 'Moderator',
                        value: `<@${interaction.user.id}>`,
                        inline: true,
                    },
                    {
                        name: 'User ID',
                        value: `\`${targetUser.id}\``,
                        inline: true,
                    },
                ],
                ephemeral: false,
            })
        }

        case 'unban': {
            const targetUser = interaction.options.getUser('user')
            const existingBan = await TicketBan.findOneAndDelete({
                guildId: interaction.guildId,
                userId: targetUser.id,
            })
            if (!existingBan) {
                return replyWarn(
                    interaction,
                    `<@${targetUser.id}> is not banned from opening tickets.`
                )
            }
            return replyAction(interaction, {
                color: 'success',
                title: '✅ Ticket unban',
                description: `<@${targetUser.id}> can open tickets again.`,
                fields: [
                    {
                        name: 'Moderator',
                        value: `<@${interaction.user.id}>`,
                        inline: true,
                    },
                ],
                ephemeral: false,
            })
        }

        case 'add': {
            const target = interaction.options.getMember('user')
            if (!target)
                return replyError(
                    interaction,
                    'That user is not in this server.'
                )
            if (
                interaction.channel
                    .permissionsFor(target)
                    ?.has(PermissionFlagsBits.ViewChannel)
            ) {
                return replyWarn(
                    interaction,
                    `<@${target.id}> already has access to this ticket.`
                )
            }
            await interaction.channel.permissionOverwrites.edit(target, {
                ViewChannel: true,
                SendMessages: true,
                ReadMessageHistory: true,
                AttachFiles: true,
                EmbedLinks: true,
            })
            return replyAction(interaction, {
                color: 'success',
                title: '➕ User added',
                description: `<@${target.id}> was added to the ticket by <@${interaction.user.id}>.`,
                ephemeral: false,
            })
        }

        case 'remove': {
            const target = interaction.options.getMember('user')
            if (!target)
                return replyError(
                    interaction,
                    'That user is not in this server.'
                )
            if (target.id === ticket.userId) {
                return replyError(
                    interaction,
                    'You can’t remove the ticket opener.'
                )
            }
            if (target.id === interaction.client.user.id) {
                return replyError(
                    interaction,
                    'I need access to this ticket to manage it.'
                )
            }
            if (
                !interaction.channel.permissionOverwrites.cache.has(target.id)
            ) {
                return replyWarn(
                    interaction,
                    `<@${target.id}> wasn't added individually (they may see it through a role).`
                )
            }
            await interaction.channel.permissionOverwrites.delete(target)
            return replyAction(interaction, {
                color: 'warn',
                title: '➖ User removed',
                description: `<@${target.id}> was removed from the ticket by <@${interaction.user.id}>.`,
                ephemeral: false,
            })
        }
    }
}
