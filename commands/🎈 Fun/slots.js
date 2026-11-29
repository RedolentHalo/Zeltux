const { SlashCommandBuilder } = require('discord.js')
const { replyAction } = require('../../utils/embeds')

// /slots — slot machine with emoji reels.

const SYMBOLS = ['🍒', '🍋', '🍇', '🔔', '⭐', '💎']
const WEIGHTS = [5, 4, 4, 3, 2, 1]

// Weighted bag built once (was rebuilt on every pick).
const BAG = SYMBOLS.flatMap((s, i) => Array(WEIGHTS[i]).fill(s))
const pick = () => BAG[Math.floor(Math.random() * BAG.length)]

// 'jackpot' | 'diamond' | 'pair' | 'none'
function outcome([a, b, c]) {
    if (a === b && b === c) return a === '💎' ? 'diamond' : 'jackpot'
    if (a === b || b === c || a === c) return 'pair'
    return 'none'
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('slots')
        .setDescription('Spin the slot machine and test your luck.'),

    async execute(interaction) {
        const reels = [pick(), pick(), pick()]

        const kind = outcome(reels)
        const result = {
            diamond: '💎💎💎 **JACKPOT!!!** You are on fire!',
            jackpot: `**JACKPOT!** Three ${reels[0]} in a row!`,
            pair: 'So close! Two of a kind.',
            none: 'No luck this time — spin again!',
        }[kind]

        await replyAction(interaction, {
            color:
                kind === 'pair'
                    ? 'warn'
                    : kind === 'none'
                      ? 'neutral'
                      : 'success',
            title: '🎰 Slot Machine',
            description: `**${reels.join(' | ')}**\n${result}`,
            ephemeral: false,
        })
    },
}

module.exports.outcome = outcome
