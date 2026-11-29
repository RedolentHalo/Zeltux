const { SlashCommandBuilder } = require('discord.js')
const fetch = require('node-fetch')
const { replyAction, replyError, replyWarn } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('define')
        .setDescription('Get the definition of a word.')
        .addStringOption((option) =>
            option
                .setName('word')
                .setDescription('The word to define')
                .setRequired(true)
                .setMaxLength(60)
        ),

    async execute(interaction) {
        const word = interaction.options.getString('word').trim()
        await interaction.deferReply()

        let data
        try {
            const response = await fetch(
                `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`,
                { timeout: 8000 }
            )
            if (response.status === 404) {
                return replyWarn(
                    interaction,
                    `No definition found for **${word}**.`
                )
            }
            if (!response.ok) throw new Error(`HTTP ${response.status}`)
            data = await response.json()
        } catch (error) {
            console.error('[define] lookup failed:', error.message)
            return replyError(
                interaction,
                'The dictionary service is not responding. Please try again later.'
            )
        }

        const entry = Array.isArray(data) ? data[0] : null
        const meanings = entry?.meanings ?? []
        if (!meanings.length) {
            return replyWarn(
                interaction,
                `No definition found for **${word}**.`
            )
        }

        // One short block per part of speech, max 3 definitions each.
        const description = meanings
            .slice(0, 4)
            .map((m) => {
                const defs = (m.definitions ?? [])
                    .slice(0, 3)
                    .map(
                        (d, i) =>
                            `**${i + 1}.** ${d.definition}${d.example ? `\n-# “${d.example}”` : ''}`
                    )
                    .join('\n')
                return `*${m.partOfSpeech ?? 'meaning'}*\n${defs}`
            })
            .join('\n\n')

        return replyAction(interaction, {
            color: 'info',
            title: `📖 ${entry.word ?? word}${entry.phonetic ? `  ·  ${entry.phonetic}` : ''}`,
            description,
            ephemeral: false,
        })
    },
}
