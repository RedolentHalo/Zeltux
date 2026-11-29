const { SlashCommandBuilder } = require('discord.js')
const { replyAction, replyError } = require('../../utils/embeds')
const fetch = require('node-fetch')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('dadjoke')
        .setDescription('Get a random dad joke!'),

    async execute(interaction) {
        let joke
        try {
            const res = await fetch('https://icanhazdadjoke.com/', {
                headers: { Accept: 'application/json' },
                timeout: 5000,
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            joke = (await res.json())?.joke
            if (!joke) throw new Error('empty response')
        } catch (error) {
            console.error('[dadjoke] fetch failed:', error.message)
            return replyError(
                interaction,
                "Couldn't fetch a dad joke right now. Try again in a moment."
            )
        }

        await replyAction(interaction, {
            color: 'info',
            title: '👨 Dad Joke',
            description: joke,
            ephemeral: false,
        })
    },
}
