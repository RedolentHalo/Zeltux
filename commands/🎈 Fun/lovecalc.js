const { SlashCommandBuilder, MessageFlags } = require('discord.js')
const { replyAction } = require('../../utils/embeds')
const { progressBar } = require('../../utils/embeds')

// /lovecalc — "ship" two members and compute their (purely random) love score.

module.exports = {
    data: new SlashCommandBuilder()
        .setName('lovecalc')
        .setDescription('Calculate the love score between two members.')
        .addUserOption((option) =>
            option
                .setName('first')
                .setDescription('First member')
                .setRequired(true)
        )
        .addUserOption((option) =>
            option
                .setName('second')
                .setDescription('Second member')
                .setRequired(true)
        ),

    async execute(interaction) {
        const first = interaction.options.getUser('first')
        const second = interaction.options.getUser('second')

        if (!first || !second) {
            return replyAction(interaction, {
                color: 'error',
                description: 'Pick two members to ship.',
            })
        }

        const same = first.id === second.id
        // Deterministic per pair so the same ship always shows the same score.
        const seed = Number(
            ((BigInt('0x' + first.id) % 10000n) * BigInt('0x' + second.id)) %
                10000n
        )
        const score = same ? 100 : seed % 101

        const verdict =
            score >= 90
                ? '💞 A match made in heaven!'
                : score >= 70
                  ? '❤️ There is real chemistry here.'
                  : score >= 45
                    ? '💌 It could work out with effort.'
                    : score >= 20
                      ? '🤷 Just friends, probably.'
                      : '💔 Better as strangers.'

        await replyAction(interaction, {
            color: score >= 70 ? 'boost' : score >= 45 ? 'music' : 'neutral',
            title: '💌 Love Calculator',
            description:
                `**${first.username}** + **${second.username}**\n` +
                `Score: \`${score}%\` ${progressBar(score / 100, 15)}\n${verdict}`,
            ephemeral: false,
        })
    },
}
