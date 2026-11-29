const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    ChannelType,
    InteractionContextType,
} = require('discord.js')
const {
    buildContainer,
    replyError,
    replySuccess,
    COLORS,
} = require('../../utils/embeds')
const TicketSettings = require('../../models/TicketSettings')
const TicketCategory = require('../../models/TicketCategory')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('createpanel')
        .setDescription('Creates a ticket panel')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setContexts(InteractionContextType.Guild)
        .addChannelOption((option) =>
            option
                .setName('channel')
                .setDescription('Channel to send the ticket panel to')
                .addChannelTypes(
                    ChannelType.GuildText,
                    ChannelType.GuildAnnouncement
                )
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('style')
                .setDescription('Panel style')
                .setRequired(true)
                .addChoices(
                    { name: 'Buttons', value: 'buttons' },
                    { name: 'Select Menu', value: 'select' }
                )
        )
        .addStringOption((option) =>
            option
                .setName('title')
                .setDescription('Panel title')
                .setMaxLength(200)
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('messageid')
                .setDescription(
                    'ID of message to use as description (must be in same channel as panel)'
                )
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('categories')
                .setDescription(
                    'Category names separated by comma (e.g: support,billing,help)'
                )
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('color')
                .setDescription('Panel color (hex)')
                .setMaxLength(7)
                .setRequired(false)
        ),

    async execute(interaction) {
        // Matches the command's default permission (Manage Server).
        if (
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyError(
                interaction,
                'You need the **Manage Server** permission to create a ticket panel.'
            )
        }
        const settings = await TicketSettings.findOne({
            guildId: interaction.guildId,
        }).lean()
        if (!settings?.enabled) {
            return replyError(
                interaction,
                'The ticket system is not set up yet. Run `/ticketsetup` first.'
            )
        }

        const channel = interaction.options.getChannel('channel')
        const style = interaction.options.getString('style')
        const title = interaction.options.getString('title')
        const messageId = interaction.options.getString('messageid').trim()
        const categoriesInput = interaction.options.getString('categories')
        const color = interaction.options.getString('color') || '#DDA0DD'

        const missing =
            channel
                .permissionsFor(interaction.guild.members.me)
                ?.missing([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                ]) ?? []
        if (missing.length) {
            return replyError(
                interaction,
                `I'm missing **${missing.join(', ')}** in ${channel}.`
            )
        }

        await interaction.deferReply({ ephemeral: true })

        try {
            const descriptionMessage = /^\d{17,20}$/.test(messageId)
                ? await channel.messages.fetch(messageId).catch(() => null)
                : null
            if (!descriptionMessage) {
                return replyError(
                    interaction,
                    `Couldn't find message \`${messageId}\` in ${channel}.`
                )
            }

            // Keep the admin's order; Discord allows at most 25 buttons/options.
            const names = [
                ...new Set(
                    categoriesInput
                        .split(',')
                        .map((c) => c.trim())
                        .filter(Boolean)
                ),
            ]
            const found = await TicketCategory.find({
                guildId: interaction.guildId,
                name: { $in: names },
            }).lean()
            const byName = new Map(found.map((c) => [c.name, c]))
            const categories = names.map((n) => byName.get(n)).filter(Boolean)
            const notFound = names.filter((n) => !byName.has(n))

            if (categories.length === 0) {
                return replyError(
                    interaction,
                    'None of those categories exist. Create them with `/ticketcategory add` first.'
                )
            }
            if (categories.length > 25) {
                return replyError(
                    interaction,
                    'A panel can hold at most **25** categories.'
                )
            }
            // customId = `ticket_<name>` must stay within Discord's 100 chars.
            const tooLong = categories.filter(
                (c) => `ticket_${c.name}`.length > 100
            )
            if (tooLong.length) {
                return replyError(
                    interaction,
                    `These category names are too long for a panel, rename them: **${tooLong.map((c) => c.name).join(', ')}**`
                )
            }

            const parsedColor = parseInt(color.replace('#', ''), 16)
            const accentColor = Number.isFinite(parsedColor)
                ? parsedColor
                : COLORS.info

            // The panel shows what the admin configured (title + the
            // referenced message + color). Category descriptions are shown
            // inside the opened ticket instead.
            const { containers, flags } = buildContainer({
                title,
                description:
                    descriptionMessage.content ||
                    'Need help? Open a ticket below.',
                color: accentColor,
                footerText:
                    style === 'buttons'
                        ? 'Click a button to open a private ticket with staff'
                        : 'Pick a category to open a private ticket with staff',
            })

            const emojiOf = (cat) => cat.emoji || undefined
            let rows
            if (style === 'buttons') {
                rows = []
                for (let i = 0; i < categories.length; i += 5) {
                    rows.push(
                        new ActionRowBuilder().addComponents(
                            categories.slice(i, i + 5).map((cat) => {
                                const button = new ButtonBuilder()
                                    .setCustomId(`ticket_${cat.name}`)
                                    .setLabel(cat.name.slice(0, 80))
                                    .setStyle(ButtonStyle.Primary)
                                if (emojiOf(cat)) button.setEmoji(cat.emoji)
                                return button
                            })
                        )
                    )
                }
            } else {
                const selectMenu = new StringSelectMenuBuilder()
                    .setCustomId('ticket_category')
                    .setPlaceholder('Select a category')
                    .addOptions(
                        categories.map((cat) => ({
                            label: cat.name.slice(0, 100),
                            value: cat.name,
                            ...(emojiOf(cat) ? { emoji: cat.emoji } : {}),
                        }))
                    )
                rows = [new ActionRowBuilder().addComponents(selectMenu)]
            }
            containers[0].addActionRowComponents(rows)

            try {
                await channel.send({
                    components: containers,
                    flags,
                    allowedMentions: { parse: [] },
                })
            } catch (error) {
                // Most common cause: a category emoji Discord doesn't accept.
                console.error('[createpanel] send failed:', error.message)
                return replyError(
                    interaction,
                    `Discord rejected the panel: \`${String(error.message).slice(0, 200)}\`\nCheck the category emojis with \`/ticketcategory list\`.`
                )
            }

            return replySuccess(
                interaction,
                `Ticket panel posted in ${channel}.${notFound.length ? `\nSkipped unknown categories: **${notFound.join(', ')}**` : ''}`
            )
        } catch (error) {
            console.error('Error creating panel:', error)
            return replyError(
                interaction,
                'Something went wrong while creating the panel.'
            )
        }
    },
}
