const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} = require('discord.js')
const { replyError } = require('../../utils/embeds')

// /rps — rock paper scissors against the bot, played with buttons.
// Uses a plain legacy message (content + action row, no Components V2 flag)
// so the result line can be edited into the same message after each throw.

const MOVES = {
    rock: { emoji: '🪨', label: 'Rock', beats: 'scissors' },
    paper: { emoji: '📄', label: 'Paper', beats: 'rock' },
    scissors: { emoji: '✂️', label: 'Scissors', beats: 'paper' },
}

// 'tie' | 'win' | 'lose' from the player's point of view
const judge = (player, bot) =>
    player === bot ? 'tie' : MOVES[player].beats === bot ? 'win' : 'lose'

const OUTCOME_TEXT = {
    tie: "It's a tie! Rematch?",
    win: '**You win!** 🎉',
    lose: 'The bot wins this one. 🤖',
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('rps')
        .setDescription('Play rock paper scissors against the bot.'),

    async execute(interaction) {
        // Per-command ids so two /rps games in one channel never cross.
        const idPrefix = `rps_${interaction.id}_`
        const buttons = (disabled = false) =>
            new ActionRowBuilder().addComponents(
                ...Object.entries(MOVES).map(([id, move]) =>
                    new ButtonBuilder()
                        .setCustomId(`${idPrefix}${id}`)
                        .setLabel(move.label)
                        .setEmoji(move.emoji)
                        .setStyle(ButtonStyle.Secondary)
                        .setDisabled(disabled)
                )
            )

        const response = await interaction.reply({
            content: '🪨 📄 ✂️ **Rock, Paper, Scissors** — pick your move!',
            components: [buttons()],
            withResponse: true,
        })
        // Collector on the reply itself (works in DMs / user-app contexts with no channel cache).
        const message = response?.resource?.message
        if (!message) return

        const collector = message.createMessageComponentCollector({
            filter: (i) => i.customId.startsWith(idPrefix),
            time: 30_000,
        })

        collector.on('collect', async (i) => {
            if (i.user.id !== interaction.user.id) {
                await replyError(
                    i,
                    'This isn’t your game — run `/rps` yourself!'
                ).catch(() => {})
                return
            }
            if (collector.ended) return // double click
            collector.stop('played')

            const playerMove = i.customId.slice(idPrefix.length)
            const botMove = Object.keys(MOVES)[Math.floor(Math.random() * 3)]
            await i
                .update({
                    content: `${MOVES[playerMove].emoji} vs ${MOVES[botMove].emoji} — ${OUTCOME_TEXT[judge(playerMove, botMove)]}`,
                    components: [buttons(true)],
                })
                .catch(() => {})
        })

        collector.on('end', async (_collected, reason) => {
            if (reason === 'played') return
            // editReply via the interaction webhook — message.edit fails where the bot isn't a member.
            await interaction
                .editReply({
                    content: '⏱️ Time ran out — run `/rps` again.',
                    components: [buttons(true)],
                })
                .catch(() => {})
        })
    },
}

module.exports.judge = judge
