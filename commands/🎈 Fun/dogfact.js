const { SlashCommandBuilder } = require('discord.js')
const fetch = require('node-fetch')
const { replyAction, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('dogfact')
        .setDescription('Get a random dog fact!'),

    async execute(interaction) {
        let fact
        try {
            const res = await fetch('https://dog-api.kinduff.com/api/facts', {
                timeout: 5000,
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            fact = (await res.json())?.facts?.[0]
            if (!fact) throw new Error('empty response')
        } catch (error) {
            console.error('[dogfact] fetch failed:', error.message)
            return replyError(
                interaction,
                "Couldn't fetch a dog fact right now. Try again in a moment."
            )
        }

        await replyAction(interaction, {
            color: 'info',
            title: '🐶 Dog Fact',
            description: fact,
            ephemeral: false,
        })
    },
}
