// commands/🎫 Tickets/manage-categories.js
// Ticket categories: add / edit / remove / list.
//
// Categories support a description (shown as a separate embed INSIDE the
// opened ticket channel — never on the panel, which shows only what the
// admin configured), per-category helper roles, a color, and an optional
// required reason (overrides the global setting per category).
// The global TicketSettings.supportRoleIds act as ticket ADMINS with access
// to every ticket; helperRoles only see their own category's tickets.

const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
} = require('discord.js')
const { replyError, replySuccess, replyAction } = require('../../utils/embeds')
const { safeChoices, respondSafe } = require('../../utils/autocomplete')
const TicketCategory = require('../../models/TicketCategory')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ticketcategory')
        .setDescription('Manage ticket categories')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('add')
                .setDescription('Add a new ticket category')
                .addStringOption((option) =>
                    option
                        .setName('name')
                        .setDescription('Name of the category')
                        .setMaxLength(80)
                        .setRequired(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('description')
                        .setDescription(
                            'What this category is for (shown inside the ticket)'
                        )
                        .setMaxLength(1000)
                        .setRequired(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('emoji')
                        .setDescription('Emoji for the category (e.g. 🛠️)')
                        .setRequired(false)
                )
                .addRoleOption((option) =>
                    option
                        .setName('helper_role')
                        .setDescription(
                            'Helper role for this category (sees these tickets only)'
                        )
                        .setRequired(false)
                )
                .addBooleanOption((option) =>
                    option
                        .setName('require_reason')
                        .setDescription(
                            'Ask for a reason modal when opening this category'
                        )
                        .setRequired(false)
                )
                .addStringOption((option) =>
                    option
                        .setName('color')
                        .setDescription(
                            'Hex color for the ticket embed (e.g. #5865F2)'
                        )
                        .setRequired(false)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('edit')
                .setDescription('Edit an existing ticket category')
                .addStringOption((option) =>
                    option
                        .setName('name')
                        .setDescription('Name of the category to edit')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('new_name')
                        .setDescription('Rename the category')
                        .setMaxLength(80)
                        .setRequired(false)
                )
                .addStringOption((option) =>
                    option
                        .setName('description')
                        .setDescription(
                            'New description (shown inside the ticket)'
                        )
                        .setMaxLength(1000)
                        .setRequired(false)
                )
                .addStringOption((option) =>
                    option
                        .setName('emoji')
                        .setDescription('New emoji for the category')
                        .setRequired(false)
                )
                .addRoleOption((option) =>
                    option
                        .setName('helper_role')
                        .setDescription('Add a helper role for this category')
                        .setRequired(false)
                )
                .addBooleanOption((option) =>
                    option
                        .setName('require_reason')
                        .setDescription(
                            'Ask for a reason modal when opening this category'
                        )
                        .setRequired(false)
                )
                .addBooleanOption((option) =>
                    option
                        .setName('clear_helper_roles')
                        .setDescription('Remove the per-category helper roles')
                        .setRequired(false)
                )
                .addStringOption((option) =>
                    option
                        .setName('color')
                        .setDescription('New hex color for the ticket embed')
                        .setRequired(false)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('remove')
                .setDescription('Remove a ticket category')
                .addStringOption((option) =>
                    option
                        .setName('name')
                        .setDescription('Name of the category to remove')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('list')
                .setDescription('List all ticket categories')
        ),

    async autocomplete(interaction) {
        const focused = interaction.options.getFocused().trim().toLowerCase()
        const categories = await TicketCategory.find(
            { guildId: interaction.guildId },
            'name'
        ).lean()
        const matches = categories
            .map((c) => c.name)
            .filter((name) => name.toLowerCase().includes(focused))
        await respondSafe(
            interaction,
            safeChoices(matches.map((name) => ({ name, value: name })))
        )
    },

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.Administrator
            )
        ) {
            return replyError(
                interaction,
                'You do not have `Administrator` permission to manage ticket categories!'
            )
        }

        const subcommand = interaction.options.getSubcommand()

        try {
            switch (subcommand) {
                case 'add':
                    return await handleAdd(interaction)
                case 'edit':
                    return await handleEdit(interaction)
                case 'remove':
                    return await handleRemove(interaction)
                case 'list':
                    return await handleList(interaction)
            }
        } catch (error) {
            console.error('[ticketcategory] Error:', error)
            return replyError(
                interaction,
                'An error occurred while managing ticket categories. Please try again.'
            )
        }
    },
}

function parseColor(input) {
    const hex = String(input ?? '')
        .trim()
        .replace(/^#/, '')
    return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex.toUpperCase()}` : null
}

// Discord rejects the whole panel message if one button/option has an
// invalid emoji, so only accept a custom emoji or a unicode emoji.
const EMOJI_RE =
    /^(?:<a?:\w{2,32}:\d{17,20}>|(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]️?⃣)[️‍⃣\u{1F3FB}-\u{1F3FF}\p{Extended_Pictographic}\p{Regional_Indicator}]*)$/u
const validEmoji = (input) => EMOJI_RE.test(String(input).trim())
const BAD_EMOJI =
    'That emoji is not valid. Use a standard emoji (e.g. 🛠️) or a custom server emoji.'
const BAD_COLOR =
    'That color is not a valid hex value. Use a format like `#5865F2`.'

async function handleAdd(interaction) {
    const name = interaction.options.getString('name')
    const description = interaction.options.getString('description')
    const emoji = interaction.options.getString('emoji')
    const helperRole = interaction.options.getRole('helper_role')
    const requireReason = interaction.options.getBoolean('require_reason')
    const colorInput = interaction.options.getString('color')
    const color = parseColor(colorInput)
    if (colorInput && color === null) return replyError(interaction, BAD_COLOR)
    if (emoji && !validEmoji(emoji)) return replyError(interaction, BAD_EMOJI)

    const existingCategory = await TicketCategory.findOne({
        guildId: interaction.guildId,
        name,
    })

    if (existingCategory) {
        return replyError(
            interaction,
            'A category with that name already exists!'
        )
    }

    const categoryData = {
        guildId: interaction.guildId,
        name,
        description,
        emoji: emoji?.trim() || '🎫',
        helperRoles: helperRole ? [helperRole.id] : [],
        color: color ?? '#DDA0DD',
    }
    if (requireReason != null) categoryData.requireReason = requireReason

    await TicketCategory.create(categoryData)

    const extras = [
        helperRole ? `helpers: ${helperRole}` : null,
        requireReason ? 'reason required' : null,
    ].filter(Boolean)

    return replySuccess(
        interaction,
        `Added ticket category: ${emoji ?? '🎫'} **${name}**${extras.length ? ` (${extras.join(', ')})` : ''}`
    )
}

async function handleEdit(interaction) {
    const name = interaction.options.getString('name')
    const category = await TicketCategory.findOne({
        guildId: interaction.guildId,
        name,
    })

    if (!category) {
        return replyError(interaction, 'Category not found!')
    }

    const changes = []

    const newName = interaction.options.getString('new_name')
    if (newName && newName !== category.name) {
        const clash = await TicketCategory.findOne({
            guildId: interaction.guildId,
            name: newName,
        })
        if (clash) {
            return replyError(
                interaction,
                `Another category named **${newName}** already exists.`
            )
        }
        category.name = newName
        changes.push(`renamed to **${newName}**`)
    }

    const description = interaction.options.getString('description')
    if (description) {
        category.description = description
        changes.push('description updated')
    }

    const emoji = interaction.options.getString('emoji')
    if (emoji) {
        if (!validEmoji(emoji)) return replyError(interaction, BAD_EMOJI)
        category.emoji = emoji.trim()
        changes.push('emoji updated')
    }

    if (interaction.options.getBoolean('clear_helper_roles')) {
        category.helperRoles = []
        changes.push('helper roles cleared')
    } else {
        const helperRole = interaction.options.getRole('helper_role')
        if (helperRole) {
            category.helperRoles = [
                ...new Set([...(category.helperRoles ?? []), helperRole.id]),
            ]
            changes.push(`helper role added: ${helperRole}`)
        }
    }

    const requireReason = interaction.options.getBoolean('require_reason')
    if (requireReason != null) {
        category.requireReason = requireReason
        changes.push(`reason ${requireReason ? 'required' : 'optional'}`)
    }

    const colorInput = interaction.options.getString('color')
    if (colorInput) {
        const color = parseColor(colorInput)
        if (color === null) return replyError(interaction, BAD_COLOR)
        category.color = color
        changes.push('color updated')
    }

    if (!changes.length) {
        return replyError(
            interaction,
            'Nothing to change — provide at least one of the edit options.'
        )
    }

    await category.save()

    return replySuccess(
        interaction,
        `Category **${name}** updated: ${changes.join(', ')}.` +
            (category.name !== name
                ? '\nRe-post panels that use it with `/createpanel` (old buttons point to the old name).'
                : '')
    )
}

async function handleRemove(interaction) {
    const name = interaction.options.getString('name')
    const result = await TicketCategory.findOneAndDelete({
        guildId: interaction.guildId,
        name,
    })

    if (!result) {
        return replyError(interaction, 'Category not found!')
    }

    return replySuccess(
        interaction,
        `Removed ticket category: **${name}**. Existing panels keep working for other categories.`
    )
}

async function handleList(interaction) {
    const categories = await TicketCategory.find({
        guildId: interaction.guildId,
    }).lean()

    if (categories.length === 0) {
        return replyError(
            interaction,
            'No ticket categories found! Create some using `/ticketcategory add`'
        )
    }

    return replyAction(interaction, {
        color: 'info',
        title: '🎫 Ticket Categories',
        description: categories
            .map(
                (cat) =>
                    `${cat.emoji || '🎫'} **${cat.name}**` +
                    (cat.helperRoles?.length
                        ? ` (helpers: ${cat.helperRoles.map((id) => `<@&${id}>`).join(' ')})`
                        : '') +
                    (cat.requireReason ? ' — *reason required*' : '') +
                    `\n> ${cat.description}`
            )
            .join('\n\n'),
    })
}
