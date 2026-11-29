const { Events } = require('discord.js')
const {
    activeGames,
    endGame,
    announce,
} = require('../commands/🎈 Fun/GuessNumber')

module.exports = {
    name: Events.MessageCreate,
    async execute(message) {
        const game = activeGames.get(message.channelId)
        if (!game || message.author.bot) return

        const content = message.content.trim()
        if (!/^-?\d+$/.test(content)) return // "5 apples" is chat, not a guess

        game.attempts++
        if (Number(content) !== game.number) return

        endGame(message.channelId)
        await message.channel
            .send(
                announce(
                    'success',
                    '🎉 We have a winner!',
                    `${message.author} guessed **${game.number}**!`,
                    {
                        thumbnailUrl: message.author.displayAvatarURL({
                            size: 128,
                        }),
                        footerText: `Solved after ${game.attempts} guess${game.attempts === 1 ? '' : 'es'}`,
                    }
                )
            )
            .catch((err) =>
                console.error(
                    '[GuessGame] winner announcement failed:',
                    err.message
                )
            )
    },
}
