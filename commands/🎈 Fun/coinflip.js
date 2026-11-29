const { SlashCommandBuilder } = require('discord.js')
const { replyAction } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('coinflip')
        .setDescription('Flips a coin and shows the result.'),

    async execute(interaction) {
        const result = Math.random() < 0.5 ? 'Heads' : 'Tails'

        await replyAction(interaction, {
            color: 'info',
            title: '🪙 Coin Flip',
            description: `It landed on **${result}**!`,
            ephemeral: false,
        })
    },
}
