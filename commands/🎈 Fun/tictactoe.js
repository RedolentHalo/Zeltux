// /tictactoe — vs a friend or the bot. Self-contained (buttons on the reply,
// state in the collector), so it's user-installable and needs no DB.
const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js')
const { buildContainer, replyError } = require('../../utils/embeds')

const LINES = [
    [0, 1, 2],
    [3, 4, 5],
    [6, 7, 8],
    [0, 3, 6],
    [1, 4, 7],
    [2, 5, 8],
    [0, 4, 8],
    [2, 4, 6],
]
const MARK = { X: '❌', O: '⭕' }

/** 'X' | 'O' | 'draw' | null */
function winner(board) {
    for (const [a, b, c] of LINES)
        if (board[a] && board[a] === board[b] && board[a] === board[c])
            return board[a]
    return board.every(Boolean) ? 'draw' : null
}

/** Bot move: win → block → centre → corner → any. */
function botMove(board, me, them) {
    const empty = board.map((v, i) => (v ? null : i)).filter((i) => i !== null)
    const finishing = (who) =>
        empty.find((i) => {
            const next = [...board]
            next[i] = who
            return winner(next) === who
        })
    for (const pick of [finishing(me), finishing(them)])
        if (pick !== undefined) return pick
    if (empty.includes(4)) return 4
    const corners = [0, 2, 6, 8].filter((i) => empty.includes(i))
    const pool = corners.length ? corners : empty
    return pool[Math.floor(Math.random() * pool.length)]
}

function rows(id, board, disabled, winLine = []) {
    return [0, 1, 2].map((r) =>
        new ActionRowBuilder().addComponents(
            [0, 1, 2].map((c) => {
                const i = r * 3 + c
                const b = new ButtonBuilder()
                    .setCustomId(`ttt:${id}:${i}`)
                    .setStyle(
                        winLine.includes(i)
                            ? ButtonStyle.Success
                            : board[i]
                              ? ButtonStyle.Secondary
                              : ButtonStyle.Primary
                    )
                    .setDisabled(disabled || Boolean(board[i]))
                return board[i] ? b.setEmoji(MARK[board[i]]) : b.setLabel('​')
            })
        )
    )
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('tictactoe')
        .setDescription('Play tic-tac-toe against a friend or me')
        .addUserOption((o) =>
            o
                .setName('opponent')
                .setDescription('Who to challenge (leave empty to play me)')
        ),
    winner,
    botMove,

    async execute(interaction) {
        const opponent = interaction.options.getUser('opponent')
        if (opponent && (opponent.id === interaction.user.id || opponent.bot)) {
            return replyError(
                interaction,
                'Pick a real opponent — or leave it empty to play against me.'
            )
        }
        const vsBot = !opponent
        const players = {
            X: interaction.user,
            O: opponent ?? interaction.client.user,
        }
        const board = Array(9).fill(null)
        let turn = 'X'
        const id = interaction.id

        const view = (status, color = 'brand', done = false, winLine = []) => ({
            components: [
                ...buildContainer({
                    color,
                    title: '❌⭕ Tic-tac-toe',
                    description: `${MARK.X} ${players.X}  vs  ${MARK.O} ${players.O}\n${status}`,
                }).containers,
                ...rows(id, board, done, winLine),
            ],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] },
        })

        const response = await interaction.reply({
            ...view(`${MARK.X} ${players.X}'s turn`),
            withResponse: true,
        })
        const message = response.resource?.message
        if (!message) return // context without a fetchable reply

        const collector = message.createMessageComponentCollector({
            idle: 120_000,
        })
        const finish = (i) => {
            const result = winner(board)
            if (!result) return false
            collector.stop('done')
            const line =
                LINES.find(
                    ([a, b, c]) =>
                        board[a] &&
                        board[a] === board[b] &&
                        board[a] === board[c]
                ) ?? []
            const text =
                result === 'draw'
                    ? "🤝 It's a **draw**!"
                    : `🏆 ${players[result]} **wins**!`
            i.update(
                view(text, result === 'draw' ? 'warn' : 'success', true, line)
            ).catch(() => {})
            return true
        }

        collector.on('collect', async (i) => {
            if (!i.customId.startsWith(`ttt:${id}:`)) return
            if (i.user.id !== players[turn].id) {
                const inGame = [players.X.id, players.O.id].includes(i.user.id)
                return i
                    .reply({
                        content: inGame
                            ? 'Wait for your turn!'
                            : "This isn't your game.",
                        ephemeral: true,
                    })
                    .catch(() => {})
            }
            const cell = Number(i.customId.split(':')[2])
            if (board[cell]) return i.deferUpdate().catch(() => {})
            board[cell] = turn
            if (finish(i)) return

            if (vsBot) {
                board[botMove(board, 'O', 'X')] = 'O'
                if (finish(i)) return
            } else {
                turn = turn === 'X' ? 'O' : 'X'
            }
            await i
                .update(view(`${MARK[turn]} ${players[turn]}'s turn`))
                .catch(() => {})
        })

        collector.on('end', (_, reason) => {
            if (reason === 'done') return
            interaction
                .editReply(
                    view(
                        '⌛ Game expired — nobody moved for 2 minutes.',
                        'neutral',
                        true
                    )
                )
                .catch(() => {})
        })
    },
}
