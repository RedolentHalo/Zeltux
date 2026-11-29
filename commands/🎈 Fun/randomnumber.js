const { SlashCommandBuilder } = require('discord.js')
const { replyAction } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('randomnumber')
        .setDescription(
            'Generates a random number between the specified range.'
        )
        .addIntegerOption((option) =>
            option
                .setName('min')
                .setDescription('Minimum number (inclusive)')
                .setRequired(true)
        )
        .addIntegerOption((option) =>
            option
                .setName('max')
                .setDescription('Maximum number (inclusive)')
                .setRequired(true)
        ),

    async execute(interaction) {
        // Accept the bounds in either order (min > max used to yield numbers outside the range).
        const a = interaction.options.getInteger('min')
        const b = interaction.options.getInteger('max')
        const min = Math.min(a, b)
        const max = Math.max(a, b)

        const randomNumber = Math.floor(Math.random() * (max - min + 1)) + min

        await replyAction(interaction, {
            color: 'info',
            title: '🎲 Random Number',
            description: `**${randomNumber}**`,
            footerText: `Between ${min} and ${max}`,
            ephemeral: false,
        })
    },
}
