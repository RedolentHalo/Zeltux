const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
} = require('discord.js')
const {
    replySuccess,
    replyError,
    buildContainer,
} = require('../../utils/embeds')

// channelId -> { number, attempts, timer }. On globalThis so /reload of this file
// doesn't split the map from the one events/GuessGame.js already holds.
const activeGames = (globalThis.__zeltuxGuessGames ??= new Map())
const GAME_TTL = 60 * 60 * 1000 // unsolved games end after 1h

function endGame(channelId) {
    const game = activeGames.get(channelId)
    if (game?.timer) clearTimeout(game.timer)
    activeGames.delete(channelId)
    return game
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('guessnumber')
        .setDescription('Start a guessing game in a specific channel.')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('start')
                .setDescription('Start a new guessing game.')
                .addChannelOption((option) =>
                    option
                        .setName('channel')
                        .setDescription(
                            'The channel where the game will be hosted.'
                        )
                        .addChannelTypes(
                            ChannelType.GuildText,
                            ChannelType.GuildAnnouncement
                        )
                        .setRequired(true)
                )
                .addIntegerOption((option) =>
                    option
                        .setName('number')
                        .setDescription('The number to guess.')
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('stop')
                .setDescription('Stop an ongoing guessing game.')
                .addChannelOption((option) =>
                    option
                        .setName('channel')
                        .setDescription(
                            'The channel where the game is running.'
                        )
                        .addChannelTypes(
                            ChannelType.GuildText,
                            ChannelType.GuildAnnouncement
                        )
                        .setRequired(true)
                )
        ),

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyError(
                interaction,
                'You need the **Manage Server** permission to manage the guessing game.'
            )
        }

        const subcommand = interaction.options.getSubcommand()
        const channel = interaction.options.getChannel('channel')

        if (subcommand === 'start') {
            const number = interaction.options.getInteger('number')

            if (activeGames.has(channel.id)) {
                return replyError(
                    interaction,
                    `There is already an active game in ${channel}!`
                )
            }

            const timer = setTimeout(() => {
                if (!endGame(channel.id)) return
                channel
                    .send(
                        announce(
                            'warn',
                            '⏱️ Time’s up!',
                            `Nobody guessed it — the number was **${number}**.`
                        )
                    )
                    .catch(() => {})
            }, GAME_TTL)
            timer.unref?.()
            activeGames.set(channel.id, { number, attempts: 0, timer })

            try {
                await channel.send(
                    announce(
                        'info',
                        '🔢 Guess the Number',
                        'A new game has started! Type your guesses in this channel.'
                    )
                )
            } catch {
                endGame(channel.id)
                return replyError(
                    interaction,
                    `I can't send messages in ${channel}.`
                )
            }

            // The answer stays private to the host.
            return replySuccess(
                interaction,
                `Game started in ${channel}. The number is **${number}**.`
            )
        }

        if (subcommand === 'stop') {
            const game = endGame(channel.id)
            if (!game) {
                return replyError(
                    interaction,
                    `There is no active game in ${channel}.`
                )
            }

            await channel
                .send(
                    announce(
                        'error',
                        '🛑 Game stopped',
                        `The game was stopped by a moderator. The number was **${game.number}**.`
                    )
                )
                .catch(() => {})
            return replySuccess(
                interaction,
                `The game in ${channel} has been stopped.`
            )
        }
    },
}

function announce(color, title, description, extra = {}) {
    const { containers, flags } = buildContainer({
        color,
        title,
        description,
        ...extra,
    })
    return { components: containers, flags }
}

module.exports.activeGames = activeGames
module.exports.endGame = endGame
module.exports.announce = announce
