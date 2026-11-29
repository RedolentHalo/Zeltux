const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js')
const fetch = require('node-fetch')
const { decode } = require('html-entities')
const { buildContainer, replyError } = require('../../utils/embeds')

const LABELS = ['A', 'B', 'C', 'D']

// Fisher–Yates (sort(() => Math.random() - 0.5) is biased).
function shuffle(arr) {
    const a = [...arr]
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('trivia')
        .setDescription('Fetches a random trivia question.'),

    async execute(interaction) {
        let question
        try {
            const res = await fetch(
                'https://opentdb.com/api.php?amount=1&type=multiple',
                { timeout: 5000 }
            )
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            question = (await res.json())?.results?.[0]
            if (!question) throw new Error('empty result')
        } catch (error) {
            console.error('[trivia] fetch failed:', error.message)
            return replyError(
                interaction,
                "Couldn't fetch a trivia question right now. Try again in a moment."
            )
        }

        const text = decode(question.question)
        const correct = decode(question.correct_answer)
        const answers = shuffle([
            correct,
            ...question.incorrect_answers.map((a) => decode(a)),
        ])
        const correctIdx = answers.indexOf(correct)
        const lines = answers.map((a, i) => `**${LABELS[i]})** ${a}`).join('\n')
        const meta = `${decode(question.category)} · ${question.difficulty}`
        // Per-command ids so two trivia messages never answer each other's clicks.
        const idPrefix = `trivia_${interaction.id}_`

        const view = (pickedIdx = null, timedOut = false) => {
            const done = pickedIdx !== null || timedOut
            const result = !done
                ? ''
                : timedOut
                  ? `\n\n⏱️ Time's up! The answer was **${LABELS[correctIdx]}) ${correct}**.`
                  : pickedIdx === correctIdx
                    ? '\n\n✅ **Correct!** Nice one.'
                    : `\n\n❌ **Wrong!** The answer was **${LABELS[correctIdx]}) ${correct}**.`
            const { containers } = buildContainer({
                color: !done
                    ? 'info'
                    : pickedIdx === correctIdx
                      ? 'success'
                      : timedOut
                        ? 'warn'
                        : 'error',
                title: '🧠 Trivia',
                description: `${text}\n\n${lines}${result}`,
                footerText: meta,
            })
            containers[0].addActionRowComponents(
                new ActionRowBuilder().addComponents(
                    LABELS.slice(0, answers.length).map((label, i) =>
                        new ButtonBuilder()
                            .setCustomId(`${idPrefix}${i}`)
                            .setLabel(label)
                            .setStyle(
                                done && i === correctIdx
                                    ? ButtonStyle.Success
                                    : done && i === pickedIdx
                                      ? ButtonStyle.Danger
                                      : ButtonStyle.Primary
                            )
                            .setDisabled(done)
                    )
                )
            )
            return {
                components: containers,
                flags: MessageFlags.IsComponentsV2,
            }
        }

        const response = await interaction.reply({
            ...view(),
            withResponse: true,
        })
        const message = response?.resource?.message
        if (!message) return // no message object (rare user-app context): question stands, buttons go quiet

        const collector = message.createMessageComponentCollector({
            filter: (i) => i.customId.startsWith(idPrefix),
            time: 30_000,
        })

        collector.on('collect', async (i) => {
            if (i.user.id !== interaction.user.id) {
                await replyError(
                    i,
                    'This isn’t your question — run `/trivia` yourself!'
                ).catch(() => {})
                return
            }
            if (collector.ended) return // double click
            collector.stop('answered')
            await i
                .update(view(Number(i.customId.slice(idPrefix.length))))
                .catch(() => {})
        })

        collector.on('end', (_collected, reason) => {
            if (reason === 'answered') return
            interaction.editReply(view(null, true)).catch(() => {})
        })
    },
}

module.exports.shuffle = shuffle
