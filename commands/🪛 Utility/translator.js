const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} = require('discord.js')
const { translate } = require('@vitalets/google-translate-api')
const { buildContainer, replyError } = require('../../utils/embeds')

// Quote a (possibly multi-line) user string without letting it break markdown.
const quote = (s) =>
    String(s)
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('translate')
        .setDescription('Translate text to a specified language.')
        .addStringOption((option) =>
            option
                .setName('text')
                .setDescription('The text to translate')
                .setRequired(true)
                .setMaxLength(1500)
        )
        .addStringOption((option) =>
            option
                .setName('language')
                .setDescription(
                    'The language to translate to (e.g., "es" for Spanish, "fr" for French)'
                )
                .setRequired(true)
                .setMaxLength(10)
        ),

    async execute(interaction) {
        const text = interaction.options.getString('text')
        const targetLanguage = interaction.options
            .getString('language')
            .trim()
            .toLowerCase()

        await interaction.deferReply()

        let res
        try {
            res = await translate(text, {
                to: targetLanguage,
                fetchOptions: { timeout: 8000 },
            })
        } catch (error) {
            console.error('[translate]', error.message)
            // Unsupported codes and rate limits both land here.
            return replyError(
                interaction,
                `Could not translate to \`${targetLanguage}\`. Check the language code or try again later.`
            )
        }

        const from = res.raw?.src
        const { containers, flags } = buildContainer({
            color: 'info',
            title: '🌐 Translation',
            description: `${quote(res.text)}`,
            fields: [
                { name: 'Original', value: quote(text) },
                { name: 'From', value: `\`${from || 'auto'}\``, inline: true },
                { name: 'To', value: `\`${targetLanguage}\``, inline: true },
            ],
        })

        containers[0].addActionRowComponents(
            new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setLabel('Language Codes')
                    .setStyle(ButtonStyle.Link)
                    .setURL('https://cloud.google.com/translate/docs/languages')
            )
        )

        await interaction.editReply({
            components: containers,
            flags,
            allowedMentions: { parse: [] },
        })
    },
}
