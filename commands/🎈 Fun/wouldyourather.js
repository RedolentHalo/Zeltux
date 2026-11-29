// /wouldyourather — random dilemma with live vote buttons. Votes live in the
// collector (one vote per person, changeable); the result is frozen when it ends.
const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js')
const { buildContainer, progressBar } = require('../../utils/embeds')

const QUESTIONS = [
    ['be able to fly', 'be invisible'],
    ['always be 10 minutes late', 'always be 20 minutes early'],
    ['have unlimited pizza', 'have unlimited tacos'],
    ['live without music', 'live without movies'],
    ['speak every language', 'play every instrument'],
    ['explore space', 'explore the deep ocean'],
    ['never use social media again', 'never watch TV again'],
    ['have a rewind button for your life', 'have a pause button for your life'],
    ['be a famous streamer', 'be a famous musician'],
    ['only whisper', 'only shout'],
    ['live in a treehouse', 'live in a houseboat'],
    ['fight one horse-sized duck', 'fight 100 duck-sized horses'],
    ['know how you die', 'know when you die'],
    ['have super speed', 'have super strength'],
    ['lose your phone', 'lose your wallet'],
    [
        'be the best player on a losing team',
        'be the worst player on a winning team',
    ],
    ['never have to sleep', 'never have to eat'],
    ['time travel to the past', 'time travel to the future'],
    ['have free Wi-Fi everywhere', 'have free coffee everywhere'],
    ['read minds', 'see 10 seconds into the future'],
    ['give up gaming for a year', 'give up junk food for a year'],
    ['have a dragon', 'be a dragon'],
    [
        'live in a world with no internet',
        'live in a world with no air conditioning',
    ],
    ['always know when someone is lying', 'always get away with lying'],
    [
        'be stuck in an elevator with your crush',
        'be stuck in an elevator with your boss',
    ],
    ['have a personal chef', 'have a personal chauffeur'],
    ['relive the same day forever', 'skip a random day every week'],
    ['only eat sweet food', 'only eat salty food'],
    ['be a wizard', 'be a superhero'],
    ['have your search history made public', 'have your DMs made public'],
]

const pick = () => QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)]

module.exports = {
    data: new SlashCommandBuilder()
        .setName('wouldyourather')
        .setDescription('Would you rather…? Vote and see what everyone picked'),
    QUESTIONS,

    async execute(interaction) {
        const [a, b] = pick()
        const votes = new Map() // userId -> 'a' | 'b'
        const id = interaction.id

        const view = (closed = false) => {
            const countA = [...votes.values()].filter((v) => v === 'a').length
            const countB = votes.size - countA
            const pct = (n) =>
                votes.size ? Math.round((n / votes.size) * 100) : 0
            const line = (label, emoji, n) =>
                `${emoji} **${label}**\n${progressBar(votes.size ? n / votes.size : 0, 16)} **${pct(n)}%** · ${n} vote${n === 1 ? '' : 's'}`
            const { containers } = buildContainer({
                color: closed ? 'neutral' : 'brand',
                title: '🤔 Would you rather…',
                description: `${line(a, '🅰️', countA)}\n\n${line(b, '🅱️', countB)}`,
                footerText: closed
                    ? `Voting closed · ${votes.size} total`
                    : 'Vote below · you can change your mind',
            })
            const buttons = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`wyr:${id}:a`)
                    .setLabel('Option A')
                    .setEmoji('🅰️')
                    .setStyle(ButtonStyle.Primary)
                    .setDisabled(closed),
                new ButtonBuilder()
                    .setCustomId(`wyr:${id}:b`)
                    .setLabel('Option B')
                    .setEmoji('🅱️')
                    .setStyle(ButtonStyle.Danger)
                    .setDisabled(closed)
            )
            return {
                components: [...containers, buttons],
                flags: MessageFlags.IsComponentsV2,
            }
        }

        const response = await interaction.reply({
            ...view(),
            withResponse: true,
        })
        const message = response.resource?.message
        if (!message) return

        const collector = message.createMessageComponentCollector({
            time: 5 * 60_000,
        })
        collector.on('collect', (i) => {
            if (!i.customId.startsWith(`wyr:${id}:`)) return
            votes.set(i.user.id, i.customId.endsWith(':a') ? 'a' : 'b')
            i.update(view()).catch(() => {})
        })
        collector.on('end', () =>
            interaction.editReply(view(true)).catch(() => {})
        )
    },
}
