const { SlashCommandBuilder } = require('discord.js')
const fetch = require('node-fetch')
const { replyAction, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('joke')
        .setDescription('Tells a random joke'),

    async execute(interaction) {
        let joke
        try {
            const res = await fetch(
                'https://official-joke-api.appspot.com/random_joke',
                { timeout: 5000 }
            )
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            joke = await res.json()
            if (!joke?.setup || !joke?.punchline)
                throw new Error('empty response')
        } catch (error) {
            console.error('[joke] fetch failed:', error.message)
            return replyError(
                interaction,
                "Couldn't fetch a joke right now. Try again in a moment."
            )
        }

        await replyAction(interaction, {
            color: 'info',
            title: '🎭 Joke',
            description: `${joke.setup}\n\n||${joke.punchline}||`,
            ephemeral: false,
        })
    },
}
