const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    InteractionContextType,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
} = require('discord.js')
const {
    buildContainer,
    replyError,
    replySuccess,
} = require('../../utils/embeds')

const NEEDED_BOT_PERMS = [
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
]
const isHttpUrl = (u) => /^https?:\/\/\S+$/i.test(String(u || '').trim())

module.exports = {
    data: new SlashCommandBuilder()
        .setName('embedbuilder')
        .setDescription('Create a custom embed using an interactive modal')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageMessages
            )
        ) {
            return replyError(
                interaction,
                'You need **Manage Messages** to use the embed builder.'
            )
        }
        // Check before opening the modal so the user doesn't type it all for nothing.
        if (!interaction.appPermissions?.has(NEEDED_BOT_PERMS)) {
            return replyError(
                interaction,
                'I need **View Channel** and **Send Messages** in this channel.'
            )
        }
        const modal = new ModalBuilder()
            .setCustomId('embed_builder')
            .setTitle('Embed Builder')

        const titleInput = new TextInputBuilder()
            .setCustomId('embed_title')
            .setLabel('Title (optional)')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('Enter the embed title')
            .setRequired(false)
            .setMaxLength(256)

        const descriptionInput = new TextInputBuilder()
            .setCustomId('embed_description')
            .setLabel('Description (required)')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Enter the embed description')
            .setRequired(true)
            .setMaxLength(4000)

        const colorInput = new TextInputBuilder()
            .setCustomId('embed_color')
            .setLabel('Color (optional, hex value)')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder('#FF0000 for red')
            .setRequired(false)
            .setMaxLength(7)

        const authorInput = new TextInputBuilder()
            .setCustomId('embed_author')
            .setLabel('Author (optional, format: name|url|icon_url)')
            .setStyle(TextInputStyle.Short)
            .setPlaceholder(
                'John Doe|https://example.com|https://example.com/icon.png'
            )
            .setRequired(false)
            .setMaxLength(300)

        const fieldsInput = new TextInputBuilder()
            .setCustomId('embed_fields')
            .setLabel('Fields (optional, format: name|value|inline)')
            .setStyle(TextInputStyle.Paragraph)
            .setPlaceholder('Field1|Value1|true\nField2|Value2|false')
            .setRequired(false)
            .setMaxLength(1000)

        const rows = [
            new ActionRowBuilder().addComponents(titleInput),
            new ActionRowBuilder().addComponents(descriptionInput),
            new ActionRowBuilder().addComponents(colorInput),
            new ActionRowBuilder().addComponents(authorInput),
            new ActionRowBuilder().addComponents(fieldsInput),
        ]

        modal.addComponents(...rows)
        await interaction.showModal(modal)
    },

    async interactionCreate(interaction) {
        if (!interaction.isModalSubmit()) return
        if (interaction.customId !== 'embed_builder') return
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageMessages
            )
        ) {
            return replyError(
                interaction,
                'You need **Manage Messages** to use the embed builder.'
            )
        }
        if (
            !interaction.channel ||
            !interaction.appPermissions?.has(NEEDED_BOT_PERMS)
        ) {
            return replyError(
                interaction,
                'I need **View Channel** and **Send Messages** in this channel.'
            )
        }

        try {
            const title = interaction.fields.getTextInputValue('embed_title')
            const description =
                interaction.fields.getTextInputValue('embed_description')
            const color = interaction.fields.getTextInputValue('embed_color')
            const authorInput =
                interaction.fields.getTextInputValue('embed_author')
            const fieldsInput =
                interaction.fields.getTextInputValue('embed_fields')

            // Parse the user-supplied color (a hex string like '#FF0000')
            // into an integer accent color that buildContainer will accept.
            let parsedColor = 'info'
            if (color) {
                const cleaned = color.replace(/^#/, '').trim()
                if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
                    parsedColor = parseInt(cleaned, 16)
                }
            }

            const opts = {
                color: parsedColor,
                description,
            }

            if (title) opts.title = title

            if (authorInput) {
                const [authorName, , authorIconUrl] = authorInput
                    .split('|')
                    .map((p) => p.trim())
                // The Components V2 container helper has no dedicated author
                // slot, so render the author name as a bold prefix on the
                // description and use the supplied icon URL as the thumbnail.
                if (authorName) {
                    opts.description = `**${authorName}**\n${opts.description}`
                }
                // A malformed URL would make Discord reject the whole message.
                if (isHttpUrl(authorIconUrl)) {
                    opts.thumbnailUrl = authorIconUrl
                }
            }

            if (fieldsInput) {
                opts.fields = fieldsInput
                    .split('\n')
                    .filter((line) => line.trim())
                    .map((field) => {
                        const [name, value, inline] = field.split('|')
                        return {
                            name: name?.trim() || '\u200b',
                            value: value?.trim() || '\u200b',
                            inline: inline?.trim().toLowerCase() === 'true',
                        }
                    })
            }

            const { containers, flags } = buildContainer(opts)
            // Only user mentions ping: Manage Messages must not grant @everyone/role pings via the bot.
            await interaction.channel.send({
                components: containers,
                flags,
                allowedMentions: { parse: ['users'] },
            })
            // The modal submit must be acknowledged or Discord shows "interaction failed".
            return replySuccess(
                interaction,
                `Embed sent in <#${interaction.channel.id}>.`
            )
        } catch (error) {
            console.error('Error creating embed:', error)
            return replyError(
                interaction,
                'Error creating embed. Check your inputs and try again.'
            )
        }
    },
}
