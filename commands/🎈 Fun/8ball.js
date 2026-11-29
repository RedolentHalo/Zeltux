const { SlashCommandBuilder } = require('discord.js')
const { replyAction } = require('../../utils/embeds')

const responses = [
    'Yes.',
    'No.',
    'Ask again later.',
    'Definitely.',
    'Maybe.',
    'Absolutely not.',
    'Absolutely!',
    'I wouldn’t count on it.',
    'It’s certain.',
    'Very doubtful.',
    'Yes, in due time.',
    'No way!',
]

module.exports = {
    data: new SlashCommandBuilder()
        .setName('8ball')
        .setDescription('Ask the Magic 8 Ball a question.')
        .addStringOption((option) =>
            option
                .setName('question')
                .setDescription('Your question for the Magic 8 Ball')
                .setMaxLength(256)
                .setRequired(true)
        ),

    async execute(interaction) {
        const question = interaction.options.getString('question')
        const response = responses[Math.floor(Math.random() * responses.length)]

        await replyAction(interaction, {
            color: 'info',
            title: '🔮 Magic 8 Ball',
            description: `> ${question}

**${response}**`,
            ephemeral: false,
        })
    },
}
