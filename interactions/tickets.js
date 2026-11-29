// interactions/tickets.js
// Ticket panel buttons, category select menu, reason modal, claim and close.
//
//   - per-category helper roles on top of the global support roles
//   - `namingPattern` from TicketSettings is honoured ({category}, {count}, {user})
//   - `requireReason` (global OR per category) opens a short modal first
//   - ticket numbers are reserved under a per-guild lock (no duplicate IDs)
//   - claim / close are single conditional DB updates (no double claim/close)
//   - every user-facing message uses the shared Components V2 helpers

const {
    ActionRowBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ChannelType,
    PermissionFlagsBits,
} = require('discord.js')
const TicketSettings = require('../models/TicketSettings')
const Ticket = require('../models/Ticket')
const TicketCategory = require('../models/TicketCategory')
const TicketBan = require('../models/TicketBan')
const closeTicket = require('../functions/closeTicket')
const { isTicketStaff, ticketButtons, setTicketRow } = closeTicket
const {
    buildContainer,
    replyError,
    replySuccess,
    replyWarn,
} = require('../utils/embeds')
const { getGuildBlocks } = require('../utils/commandAccess')

const ID = 'tickets'

// Modal customId = `ticket_reason:<category>`. The bare `ticket_reason` id
// (category in a text field) is still accepted for modals opened before.
const REASON_MODAL_ID = 'ticket_reason'
const REASON_INPUT_ID = 'ticket_reason_input'
const CATEGORY_FIELD_ID = 'ticket_reason_category'

const P = PermissionFlagsBits
const MEMBER_PERMS = [
    P.ViewChannel,
    P.SendMessages,
    P.ReadMessageHistory,
    P.AttachFiles,
    P.EmbedLinks,
]
// The bot needs its own overwrite, or a non-admin bot locks itself out of
// the channel it just created (and can't post the welcome / delete it later).
const BOT_PERMS = [...MEMBER_PERMS, P.ManageChannels]

const unix = (date = Date.now()) => Math.floor(new Date(date).getTime() / 1000)
const hexColor = (hex) => {
    const n = parseInt(String(hex ?? '').replace('#', ''), 16)
    return Number.isFinite(n) ? n : 'brand'
}

module.exports = handler
module.exports.ID = ID

async function handler(interaction) {
    if (
        !interaction.isButton() &&
        !interaction.isStringSelectMenu() &&
        !interaction.isModalSubmit()
    ) {
        return false
    }

    // CustomId gate FIRST: unrelated interactions must not trigger a DB read.
    const id = interaction.customId
    const isTicketInteraction =
        id === 'close_ticket' ||
        id === 'claim_ticket' ||
        (typeof id === 'string' && id.startsWith('ticket_'))
    if (!isTicketInteraction || !interaction.inGuild()) return false

    const settings = await TicketSettings.findOne({
        guildId: interaction.guildId,
    }).lean()
    if (!settings?.enabled) {
        await replyWarn(
            interaction,
            'The ticket system is not enabled in this server.'
        ).catch(() => {})
        return true
    }

    // Panels are long-lived messages, so a module the admin disabled AFTER
    // the panel was posted must stop working too.
    const blocks = await getGuildBlocks(interaction.guildId).catch(() => null)
    if (blocks?.disabledModules?.includes('tickets')) {
        await replyWarn(
            interaction,
            'The ticket module is disabled in this server.'
        ).catch(() => {})
        return true
    }

    if (interaction.isButton() && id === 'close_ticket')
        return handleClose(interaction, settings)
    if (interaction.isButton() && id === 'claim_ticket')
        return handleClaim(interaction, settings)

    // --- Category selection (button / select menu / reason modal) ---
    let categoryName
    if (interaction.isButton()) {
        categoryName = id.slice('ticket_'.length)
    } else if (interaction.isStringSelectMenu()) {
        if (id !== 'ticket_category') return false
        categoryName = interaction.values[0]
    } else {
        if (id === REASON_MODAL_ID) {
            categoryName =
                interaction.fields.getTextInputValue(CATEGORY_FIELD_ID)
        } else if (id.startsWith(`${REASON_MODAL_ID}:`)) {
            categoryName = id.slice(REASON_MODAL_ID.length + 1)
        } else {
            return false
        }
        await createTicket(interaction, settings, categoryName, true)
        return true
    }

    const category = await TicketCategory.findOne({
        guildId: interaction.guildId,
        name: categoryName,
    }).lean()
    if (!category) {
        await replyError(
            interaction,
            'That ticket category no longer exists. Ask staff to update the panel.'
        )
        return true
    }

    // A category value overrides the global setting; null/undefined inherits it.
    const requireReason =
        category.requireReason != null
            ? category.requireReason
            : settings.requireReason
    if (requireReason) {
        const modalId = `${REASON_MODAL_ID}:${categoryName}`
        if (modalId.length > 100) {
            await replyError(
                interaction,
                'This category name is too long. Ask an admin to rename it.'
            )
            return true
        }
        const modal = new ModalBuilder()
            .setCustomId(modalId)
            .setTitle(`New ${categoryName} ticket`.slice(0, 45))
            .addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId(REASON_INPUT_ID)
                        .setLabel('Describe your issue')
                        .setStyle(TextInputStyle.Paragraph)
                        .setRequired(true)
                        .setMinLength(5)
                        .setMaxLength(500)
                        .setPlaceholder('What do you need help with?')
                )
            )
        await interaction
            .showModal(modal)
            .catch((err) =>
                console.error('[tickets] showModal failed:', err.message)
            )
        return true
    }

    await createTicket(interaction, settings, categoryName, false)
    return true
}

// Shared lookup for close/claim: the ticket is identified by its DB doc
// (guild + channel), never by the channel name.
async function loadTicket(interaction) {
    const ticket = await Ticket.findOne({
        guildId: interaction.guildId,
        channelId: interaction.channelId,
        status: 'open',
    }).lean()
    const category = ticket
        ? await TicketCategory.findById(ticket.categoryId)
              .lean()
              .catch(() => null)
        : null
    return { ticket, category }
}

// ---------------------------------------------------------------- close

async function handleClose(interaction, settings) {
    try {
        await interaction.deferReply({ ephemeral: true })
        const { ticket, category } = await loadTicket(interaction)
        if (!ticket)
            return replyError(
                interaction,
                'This channel is not an open ticket.'
            ).then(() => true)

        if (
            ticket.userId !== interaction.user.id &&
            !isTicketStaff(interaction.member, settings, category)
        ) {
            await replyError(
                interaction,
                'Only the ticket opener or support staff can close this ticket.'
            )
            return true
        }

        await closeTicket(interaction.channel, interaction.user)
        await replySuccess(
            interaction,
            'Ticket closed. The transcript has been saved.'
        )
    } catch (error) {
        if (!error.expected)
            console.error('[tickets] Error closing ticket:', error)
        await replyError(
            interaction,
            error.expected
                ? error.message
                : 'Something went wrong while closing the ticket. Please try again.'
        ).catch(() => {})
    }
    return true
}

// ---------------------------------------------------------------- claim

async function handleClaim(interaction, settings) {
    try {
        await interaction.deferReply({ ephemeral: true })
        const { ticket, category } = await loadTicket(interaction)
        if (!ticket)
            return replyError(
                interaction,
                'This channel is not an open ticket.'
            ).then(() => true)

        if (!isTicketStaff(interaction.member, settings, category)) {
            await replyError(
                interaction,
                'Only support staff can claim tickets.'
            )
            return true
        }

        // Conditional update: of two simultaneous clicks only one wins.
        const claimed = await Ticket.findOneAndUpdate(
            { _id: ticket._id, status: 'open', claimedBy: null },
            { $set: { claimedBy: interaction.user.id, claimedAt: new Date() } },
            { new: true }
        )
        if (!claimed) {
            const current = await Ticket.findById(ticket._id).lean()
            await replyWarn(
                interaction,
                current?.claimedBy
                    ? `This ticket is already claimed by <@${current.claimedBy}>.`
                    : 'This ticket is no longer open.'
            )
            return true
        }

        await setTicketRow(
            interaction.message,
            ticketButtons(interaction.user.username)
        ).catch((err) =>
            console.error(
                '[tickets] could not update claim button:',
                err.message
            )
        )

        const notice = buildContainer({
            color: 'success',
            title: '🙋 Ticket claimed',
            description: `<@${interaction.user.id}> will be handling this ticket, <@${ticket.userId}>.`,
        })
        await interaction.channel
            .send({
                components: notice.containers,
                flags: notice.flags,
                allowedMentions: { users: [ticket.userId] },
            })
            .catch(() => {})

        await replySuccess(interaction, `You claimed \`${ticket.ticketId}\`.`)

        const logChannel = interaction.guild.channels.cache.get(
            settings.logChannelId
        )
        if (logChannel?.isTextBased()) {
            const log = buildContainer({
                color: 'success',
                title: '🙋 Ticket claimed',
                fields: [
                    {
                        name: 'Ticket',
                        value: `\`${ticket.ticketId}\``,
                        inline: true,
                    },
                    {
                        name: 'Channel',
                        value: `<#${interaction.channelId}>`,
                        inline: true,
                    },
                    {
                        name: 'Claimed by',
                        value: `<@${interaction.user.id}>`,
                        inline: true,
                    },
                    {
                        name: 'Opened by',
                        value: `<@${ticket.userId}>`,
                        inline: true,
                    },
                ],
            })
            await logChannel
                .send({
                    components: log.containers,
                    flags: log.flags,
                    allowedMentions: { parse: [] },
                })
                .catch(() => {})
        }
    } catch (error) {
        console.error('[tickets] Error handling ticket claim:', error)
        await replyError(
            interaction,
            'Something went wrong while claiming the ticket.'
        ).catch(() => {})
    }
    return true
}

// ---------------------------------------------------------------- create

// shortcut: in-process per-guild lock (the bot runs as a single process, no
// sharding). If the bot is ever sharded across processes, move numbering to
// an atomic DB counter.
const guildLocks = new Map()
function withGuildLock(guildId, fn) {
    const run = (guildLocks.get(guildId) ?? Promise.resolve()).then(fn, fn)
    const tail = run.catch(() => {})
    guildLocks.set(guildId, tail)
    tail.then(() => {
        if (guildLocks.get(guildId) === tail) guildLocks.delete(guildId)
    })
    return run
}

const PENDING_PREFIX = 'pending-'

async function createTicket(interaction, settings, categoryName, withReason) {
    // ACK FIRST: channel creation on the REST API can take seconds.
    try {
        await interaction.deferReply({ ephemeral: true })
    } catch {
        return true // token already expired; nothing we can answer
    }

    let reserved = null
    let ticketChannel = null
    let committed = false
    try {
        const guild = interaction.guild
        const user = interaction.user
        const reason = withReason
            ? interaction.fields.getTextInputValue(REASON_INPUT_ID).trim()
            : null

        const ban = await TicketBan.findOne({
            guildId: guild.id,
            userId: user.id,
        }).lean()
        if (ban) {
            await replyError(
                interaction,
                `You are banned from opening tickets.\n**Reason:** ${ban.reason ?? 'No reason given.'}`
            )
            return true
        }

        const category = await TicketCategory.findOne({
            guildId: guild.id,
            name: categoryName,
        })
        if (!category) {
            await replyError(
                interaction,
                'That ticket category no longer exists. Ask staff to update the panel.'
            )
            return true
        }

        const parent = guild.channels.cache.get(settings.categoryId)
        if (parent?.type !== ChannelType.GuildCategory) {
            await replyError(
                interaction,
                'The ticket category channel no longer exists. Ask an admin to run `/ticketsetup` again.'
            )
            return true
        }
        const missing = parent
            .permissionsFor(guild.members.me)
            ?.missing(BOT_PERMS) ?? ['ManageChannels']
        if (missing.length) {
            await replyError(
                interaction,
                `I'm missing permissions in the ticket category: **${missing.join(', ')}**. Ask an admin to fix this.`
            )
            return true
        }

        // Reserve the ticket (limit check + number) under the guild lock, so
        // simultaneous clicks can't get the same number or exceed the limit.
        reserved = await withGuildLock(guild.id, async () => {
            // Drop reservations left behind by a crash mid-creation.
            await Ticket.deleteMany({
                guildId: guild.id,
                channelId: { $regex: `^${PENDING_PREFIX}` },
                createdAt: { $lt: new Date(Date.now() - 10 * 60_000) },
            }).catch(() => {})

            const open = await Ticket.countDocuments({
                guildId: guild.id,
                userId: user.id,
                status: 'open',
            })
            if (open >= settings.ticketLimit) return null

            const number =
                (await Ticket.countDocuments({ guildId: guild.id })) + 1
            const doc = await Ticket.create({
                guildId: guild.id,
                ticketId: `${category.name.toUpperCase()}-${number}`,
                channelId: `${PENDING_PREFIX}${interaction.id}`,
                userId: user.id,
                categoryId: category._id,
                categoryName: category.name,
                reason,
            })
            return { doc, number }
        })
        if (!reserved) {
            await replyWarn(
                interaction,
                `You already have **${settings.ticketLimit}** open ticket(s). Close one before opening another.`
            )
            return true
        }

        const channelName = `ticket-${(
            settings.namingPattern || '{category}-{count}'
        )
            .replace(/\{category\}/g, category.name)
            .replace(/\{count\}/g, String(reserved.number))
            .replace(/\{user\}/g, user.username)}`
            .toLowerCase()
            .replace(/[^a-z0-9-]/g, '-')
            .replace(/-+/g, '-')
            .slice(0, 100)

        // Global support roles see every ticket; helper roles only their
        // category. Deleted roles are skipped (channels.create would throw).
        const accessRoleIds = [
            ...new Set([
                ...(settings.supportRoleIds ?? []),
                ...(category.helperRoles ?? []),
            ]),
        ].filter((roleId) => guild.roles.cache.has(roleId))

        ticketChannel = await guild.channels.create({
            name: channelName,
            type: ChannelType.GuildText,
            parent: parent.id,
            reason: `Ticket ${reserved.doc.ticketId} opened by ${user.id}`,
            permissionOverwrites: [
                { id: guild.id, deny: [P.ViewChannel] },
                { id: guild.members.me.id, allow: BOT_PERMS },
                { id: user.id, allow: MEMBER_PERMS },
                ...accessRoleIds.map((roleId) => ({
                    id: roleId,
                    allow: MEMBER_PERMS,
                })),
            ],
        })

        const ticket = reserved.doc
        ticket.channelId = ticketChannel.id
        await ticket.save()
        committed = true

        const welcomeText = (
            settings.welcomeMessage ||
            'Welcome {user}! Support will be with you shortly.'
        )
            .replace(/\{user\}/g, `<@${user.id}>`)
            .replace(/\{category\}/g, category.name)

        const welcome = buildContainer({
            color: hexColor(category.color),
            title: `${category.emoji || '🎫'} ${category.name} ticket`,
            description: welcomeText,
            thumbnailUrl: user.displayAvatarURL({ size: 128 }),
            fields: [
                {
                    name: 'Ticket',
                    value: `\`${ticket.ticketId}\``,
                    inline: true,
                },
                { name: 'Opened by', value: `<@${user.id}>`, inline: true },
                { name: 'Opened', value: `<t:${unix()}:R>`, inline: true },
                ...(accessRoleIds.length
                    ? [
                          {
                              name: 'Staff',
                              value: accessRoleIds
                                  .map((r) => `<@&${r}>`)
                                  .join(' '),
                          },
                      ]
                    : []),
            ],
            footerText:
                'Staff can claim this ticket · press Close once your issue is resolved',
        })
        const description = String(category.description ?? '').trim()
        const descriptionPanel = description
            ? buildContainer({
                  color: hexColor(category.color),
                  title: '📝 Ticket description',
                  description,
              })
            : null
        const reasonPanel = reason
            ? buildContainer({
                  color: hexColor(category.color),
                  title: '📌 Reason',
                  description: reason.slice(0, 1000),
              })
            : null
        const containers = [
            ...welcome.containers,
            ...(descriptionPanel?.containers ?? []),
            ...(reasonPanel?.containers ?? []),
        ]
        const flags = welcome.flags

        await ticketChannel
            .send({
                components: [...containers, ticketButtons()],
                flags,
                // Ping only the opener and the ticket staff roles, never
                // @everyone or anyone mentioned in the reason text.
                allowedMentions: { users: [user.id], roles: accessRoleIds },
            })
            .catch((err) =>
                console.error('[tickets] welcome message failed:', err.message)
            )

        await replySuccess(
            interaction,
            `Your ticket is ready: <#${ticketChannel.id}>`
        )
        return true
    } catch (error) {
        console.error('[tickets] Error creating ticket:', error)
        // Roll back so a failed creation doesn't count toward the user's limit
        // or leave an orphan channel behind.
        if (reserved && !committed) {
            await Ticket.deleteOne({ _id: reserved.doc._id }).catch(() => {})
            await ticketChannel
                ?.delete('Ticket creation failed')
                .catch(() => {})
        }
        await replyError(
            interaction,
            'Something went wrong while creating your ticket. Please try again in a moment.'
        ).catch(() => {})
        return true
    }
}
