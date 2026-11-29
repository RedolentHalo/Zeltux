const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js')
const { buildContainer } = require('../../utils/embeds')

const MAX_INPUT = 200
const IDLE_MS = 5 * 60 * 1000
const MAX_MS = 14 * 60 * 1000 // interaction token (editReply) dies at 15 min

// [customId suffix, label, style]; ids are prefixed with "calc_" so they can
// never collide with another feature's buttons.
const LAYOUT = [
    [
        ['clear', 'C', ButtonStyle.Danger],
        ['pi', 'π', ButtonStyle.Secondary],
        ['power', '^', ButtonStyle.Primary],
        ['percent', '%', ButtonStyle.Primary],
        ['decimal', '.', ButtonStyle.Secondary],
    ],
    [
        ['7', '7'],
        ['8', '8'],
        ['9', '9'],
        ['divide', '➗', ButtonStyle.Primary],
        ['add', '➕', ButtonStyle.Primary],
    ],
    [
        ['4', '4'],
        ['5', '5'],
        ['6', '6'],
        ['subtract', '➖', ButtonStyle.Primary],
        ['multiply', '✖️', ButtonStyle.Primary],
    ],
    [
        ['1', '1'],
        ['2', '2'],
        ['3', '3'],
        ['equals', '=', ButtonStyle.Success],
        ['back', '←', ButtonStyle.Secondary],
    ],
    [
        ['0', '0'],
        ['open-bracket', '('],
        ['close-bracket', ')'],
        ['end-session', 'End Session', ButtonStyle.Primary],
    ],
]

const SYMBOLS = {
    add: '+',
    subtract: '-',
    multiply: '*',
    divide: '/',
    power: '^',
    percent: '%',
    pi: 'π',
    'open-bracket': '(',
    'close-bracket': ')',
}

const buildRows = (disabled = false) =>
    LAYOUT.map((row) =>
        new ActionRowBuilder().addComponents(
            row.map(([id, label, style = ButtonStyle.Secondary]) =>
                new ButtonBuilder()
                    .setCustomId(`calc_${id}`)
                    .setLabel(label)
                    .setStyle(style)
                    .setDisabled(disabled)
            )
        )
    )

function payload(input, disabled = false) {
    const { containers, flags } = buildContainer({
        color: disabled ? 'neutral' : 'info',
        title: '🧮 Calculator',
        description: `\`\`\`\n${input || ' '}\n\`\`\``,
        footerText: disabled ? 'Session ended' : undefined,
    })
    containers[0].addActionRowComponents(...buildRows(disabled))
    return { components: containers, flags }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('calculator')
        .setDescription('A simple scientific calculator.'),

    async execute(interaction) {
        let input = ''

        // Collect on the reply message itself: works in DMs / user-app
        // contexts and never picks up clicks from another calculator.
        const response = await interaction.reply({
            ...payload(input),
            withResponse: true,
        })
        const message = response.resource?.message
        if (!message) return

        const collector = message.createMessageComponentCollector({
            filter: (i) => i.customId.startsWith('calc_'),
            idle: IDLE_MS,
            time: MAX_MS,
        })

        collector.on('collect', async (i) => {
            if (i.user.id !== interaction.user.id) {
                return i
                    .reply({
                        content:
                            'This calculator belongs to someone else — run `/calculator` for your own.',
                        flags: MessageFlags.Ephemeral,
                    })
                    .catch(() => {})
            }
            const id = i.customId.slice(5)
            if (id === 'end-session') {
                collector.stop('ended')
                return i.update(payload(input, true)).catch(() => {})
            }
            if (/^\d$/.test(id)) input += id
            else if (id === 'decimal') input += '.'
            else if (id === 'clear') input = ''
            else if (id === 'back')
                input = input.trimEnd().slice(0, -1).trimEnd()
            else if (id === 'equals') input = formatResult(evaluate(input))
            else if (SYMBOLS[id])
                input += ['(', ')', 'π', '%'].includes(SYMBOLS[id])
                    ? SYMBOLS[id]
                    : ` ${SYMBOLS[id]} `
            input = input.slice(0, MAX_INPUT)
            await i.update(payload(input)).catch(() => {})
        })

        collector.on('end', (_, reason) => {
            if (reason === 'ended') return
            // Timed out: grey the keypad out so nothing looks clickable.
            interaction.editReply(payload(input, true)).catch(() => {})
        })
    },
}

const formatResult = (n) =>
    n === null
        ? 'Error'
        : String(Number.isInteger(n) ? n : Number(n.toPrecision(12)))

// Safe arithmetic evaluator (replaces eval): numbers, π, + - * / ^ %, unary
// +/-, parentheses. "%" is postfix percent (50% = 0.5). Returns null on any
// syntax error or non-finite result.
function evaluate(src) {
    const tokens = String(src).match(/\d*\.?\d+|\d+\.|π|[-+*/^%()]|\S/g) || []
    let pos = 0
    const peek = () => tokens[pos]
    const fail = () => {
        throw new Error('syntax')
    }

    function expr() {
        let v = term()
        while (peek() === '+' || peek() === '-')
            v = tokens[pos++] === '+' ? v + term() : v - term()
        return v
    }
    function term() {
        let v = unary()
        while (peek() === '*' || peek() === '/')
            v = tokens[pos++] === '*' ? v * unary() : v / unary()
        return v
    }
    function unary() {
        if (peek() === '-') {
            pos++
            return -unary()
        }
        if (peek() === '+') {
            pos++
            return unary()
        }
        return power()
    }
    function power() {
        const base = postfix()
        if (peek() === '^') {
            pos++
            return base ** unary()
        } // right-assoc
        return base
    }
    function postfix() {
        let v = primary()
        while (peek() === '%') {
            pos++
            v /= 100
        }
        return v
    }
    function primary() {
        const t = tokens[pos++]
        if (t === undefined) fail()
        if (t === 'π') return Math.PI
        if (t === '(') {
            const v = expr()
            if (tokens[pos++] !== ')') fail()
            return v
        }
        if (/^(\d*\.?\d+|\d+\.)$/.test(t)) return Number(t)
        return fail()
    }

    try {
        if (!tokens.length) return null
        const v = expr()
        if (pos !== tokens.length || !Number.isFinite(v)) return null
        return v
    } catch {
        return null
    }
}

module.exports.evaluate = evaluate
module.exports.formatResult = formatResult
