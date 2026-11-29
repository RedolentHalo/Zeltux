const { SlashCommandBuilder } = require('discord.js')
const { replyAction, replyError } = require('../../utils/embeds')
const fetch = require('node-fetch')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('catfact')
        .setDescription('Get a random cat fact!'),

    async execute(interaction) {
        let fact
        try {
            const res = await fetch('https://catfact.ninja/fact', {
                timeout: 5000,
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            fact = (await res.json())?.fact
            if (!fact) throw new Error('empty response')
        } catch (error) {
            console.error('[catfact] fetch failed:', error.message)
            return replyError(
                interaction,
                "Couldn't fetch a cat fact right now. Try again in a moment."
            )
        }

        await replyAction(interaction, {
            color: 'info',
            title: '🐱 Cat Fact',
            description: fact,
            ephemeral: false,
        })
    },
}
