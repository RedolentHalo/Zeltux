// functions/closeTicket.js
// Closes a ticket: claims the open→closed transition atomically, saves the
// HTML transcript (Cloudflare Worker, else file attachment), posts it to the
// log channel + DMs the opener, then deletes the channel.
// Also exports the small ticket helpers shared by interactions/tickets.js and
// the /ticket command (staff check, claim row).

const {
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    ComponentType,
    FileBuilder,
    MessageFlags,
    PermissionFlagsBits,
} = require('discord.js')
const TranscriptGenerator = require('./transcriptGenerator')
const Ticket = require('../models/Ticket')
const TicketSettings = require('../models/TicketSettings')
const { uploadTranscript } = require('../utils/transcript')
const { buildContainer } = require('../utils/embeds')

// Errors whose message is safe to show to the user as-is.
const ticketError = (message) =>
    Object.assign(new Error(message), { expected: true })

const unix = (date) => Math.floor(new Date(date ?? Date.now()).getTime() / 1000)

/**
 * Ticket staff = ManageChannels holders, the global support roles, and the
 * ticket category's helper roles (plus the legacy category.supportRoles).
 */
function isTicketStaff(member, settings, category) {
    if (!member) return false
    if (member.permissions?.has?.(PermissionFlagsBits.ManageChannels))
        return true
    const roleIds = [
        ...(settings?.supportRoleIds ?? []),
        ...(category?.helperRoles ?? []),
        ...(category?.supportRoles ?? []),
    ]
    const has = (id) =>
        Array.isArray(member.roles)
            ? member.roles.includes(id)
            : member.roles?.cache?.has(id)
    return roleIds.some(has)
}

/** Claim + Close row. With `claimedBy` the claim button is a disabled label. */
function ticketButtons(claimedByName = null) {
    const claim = claimedByName
        ? new ButtonBuilder()
              .setCustomId('view_claim')
              .setLabel(`Claimed by ${claimedByName}`.slice(0, 80))
              .setEmoji('🙋')
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(true)
        : new ButtonBuilder()
              .setCustomId('claim_ticket')
              .setLabel('Claim')
              .setEmoji('🙋')
              .setStyle(ButtonStyle.Success)
    const close = new ButtonBuilder()
        .setCustomId('close_ticket')
        .setLabel('Close')
        .setEmoji('🔒')
        .setStyle(ButtonStyle.Danger)
    return new ActionRowBuilder().addComponents(claim, close)
}

/**
 * Swap the button row on a ticket welcome message. Works for both the new
 * Components V2 welcome (container + top-level row, flag must be kept) and
 * legacy embed welcomes from tickets opened before the V2 switch.
 */
async function setTicketRow(message, row) {
    if (!message) return
    if (message.flags?.has(MessageFlags.IsComponentsV2)) {
        const kept = message.components.filter(
            (c) => c.type !== ComponentType.ActionRow
        )
        await message.edit({
            components: [...kept, row],
            flags: MessageFlags.IsComponentsV2,
        })
    } else {
        await message.edit({ components: [row] })
    }
}

/** The bot's welcome message (the one carrying claim/close buttons). */
async function findWelcomeMessage(channel) {
    // Oldest messages first: `after: channel.id` starts at channel creation.
    const messages = await channel.messages
        .fetch({ after: channel.id, limit: 10 })
        .catch(() => null)
    const hasTicketRow = (m) =>
        m.author.id === channel.client.user.id &&
        m.components.some(
            (c) =>
                c.type === ComponentType.ActionRow &&
                c.components.some((b) =>
                    ['claim_ticket', 'view_claim'].includes(b.customId)
                )
        )
    return messages?.find(hasTicketRow) ?? null
}

/**
 * @param {import('discord.js').TextChannel} channel
 * @param {import('discord.js').User} closer
 * @param {string} [reason]
 */
async function closeTicket(channel, closer, reason = 'No reason provided') {
    const guild = channel.guild

    // Single conditional update: of two simultaneous close clicks only one
    // gets the document back, so only one transcript is ever built.
    const ticket = await Ticket.findOneAndUpdate(
        { guildId: guild.id, channelId: channel.id, status: 'open' },
        {
            $set: {
                status: 'closed',
                closedAt: new Date(),
                closedBy: closer.id,
            },
        },
        { new: true }
    )
    if (!ticket)
        throw ticketError(
            'This is not an open ticket, or it is already being closed.'
        )

    const reopen = () =>
        Ticket.updateOne(
            { _id: ticket._id },
            { $set: { status: 'open' }, $unset: { closedAt: 1, closedBy: 1 } }
        ).catch((err) =>
            console.error('[closeTicket] could not reopen ticket:', err)
        )

    try {
        const settings = await TicketSettings.findOne({
            guildId: guild.id,
        }).lean()

        const transcript = await uploadTranscript({
            channel,
            ticket,
            closedById: closer.id,
            note: reason,
        }).catch((err) => {
            console.error('[closeTicket] transcript build failed:', err)
            return { url: null, attachment: null, messages: null }
        })
        const { url: transcriptUrl, attachment: htmlFile } = transcript

        // Plain-text copy (no media re-upload: the HTML transcript inlines it).
        const txt = transcript.messages
            ? await TranscriptGenerator.generateTranscript(
                  channel,
                  closer,
                  transcript.messages
              )
                  .then((r) => r.transcript)
                  .catch(() => null)
            : null

        const files = [htmlFile, txt].filter(Boolean)
        const buildLog = () => {
            const { containers, flags } = buildContainer({
                color: 'neutral',
                title: '🔒 Ticket closed',
                description: `**#${channel.name}** · \`${ticket.ticketId}\``,
                fields: [
                    {
                        name: 'Opened by',
                        value: `<@${ticket.userId}>`,
                        inline: true,
                    },
                    {
                        name: 'Closed by',
                        value: `<@${closer.id}>`,
                        inline: true,
                    },
                    {
                        name: 'Category',
                        value: ticket.categoryName,
                        inline: true,
                    },
                    {
                        name: 'Opened',
                        value: `<t:${unix(ticket.createdAt)}:R>`,
                        inline: true,
                    },
                    ...(ticket.claimedBy
                        ? [
                              {
                                  name: 'Claimed by',
                                  value: `<@${ticket.claimedBy}>`,
                                  inline: true,
                              },
                          ]
                        : []),
                    { name: 'Reason', value: reason },
                    ...(transcriptUrl
                        ? [
                              {
                                  name: 'Transcript',
                                  value: `[View in browser](${transcriptUrl})`,
                              },
                          ]
                        : []),
                ],
            })
            // V2 messages only show attachments that a File component references.
            for (const f of files) {
                containers[0].addFileComponents(
                    new FileBuilder().setURL(`attachment://${f.name}`)
                )
            }
            return {
                components: containers,
                flags,
                files,
                allowedMentions: { parse: [] },
            }
        }

        let logSaved = false
        const logChannel = settings?.logChannelId
            ? guild.channels.cache.get(settings.logChannelId)
            : null
        if (logChannel?.isTextBased()) {
            logSaved = await logChannel
                .send(buildLog())
                .then(() => true)
                .catch((err) => {
                    console.error(
                        '[closeTicket] log channel send failed:',
                        err.message
                    )
                    return false
                })
        }

        const dmSaved = await channel.client.users
            .fetch(ticket.userId)
            .then((u) => u.send(buildLog()))
            .then(() => true)
            .catch(() => false) // DMs closed / user gone

        // Never delete the channel when the transcript exists nowhere.
        const saved =
            Boolean(transcriptUrl) ||
            (files.length > 0 && (logSaved || dmSaved))
        if (!saved) {
            await reopen()
            throw ticketError(
                'The transcript could not be saved (upload failed and the log channel/DM could not receive it), so the ticket was left open. Check the log channel permissions and try again.'
            )
        }

        if (transcriptUrl) {
            await Ticket.updateOne(
                { _id: ticket._id },
                { $set: { transcriptUrl } }
            ).catch(() => {})
        }

        const notice = buildContainer({
            color: 'error',
            title: '🔒 Ticket closed',
            description: `Closed by <@${closer.id}> · this channel will be deleted <t:${unix(Date.now() + 5000)}:R>.`,
            fields: [{ name: 'Reason', value: reason }],
        })
        await channel
            .send({
                components: notice.containers,
                flags: notice.flags,
                allowedMentions: { parse: [] },
            })
            .catch(() => {})

        setTimeout(() => {
            channel
                .delete(`Ticket ${ticket.ticketId} closed by ${closer.id}`)
                .catch((err) =>
                    console.error(
                        '[closeTicket] could not delete channel:',
                        err.message
                    )
                )
        }, 5000)

        return { success: true, ticket, transcriptUrl }
    } catch (error) {
        if (!error.expected) {
            console.error('[closeTicket] failed:', error)
            await reopen()
        }
        throw error
    }
}

module.exports = closeTicket
module.exports.isTicketStaff = isTicketStaff
module.exports.ticketButtons = ticketButtons
module.exports.setTicketRow = setTicketRow
module.exports.findWelcomeMessage = findWelcomeMessage
module.exports.ticketError = ticketError
