// /poll — native Discord poll. Discord stores and counts the votes, so there's
// no DB, no collector and nothing to break on restart.
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError } = require('../../utils/embeds')

/** "Pizza | Tacos | Sushi" → ['Pizza','Tacos','Sushi'] (deduped, trimmed). */
function parseAnswers(raw) {
    return [
        ...new Set(
            String(raw ?? '')
                .split('|')
                .map((a) => a.trim())
                .filter(Boolean)
        ),
    ]
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('poll')
        .setDescription('Create a native Discord poll')
        .addStringOption((o) =>
            o
                .setName('question')
                .setDescription('What are you asking?')
                .setMaxLength(300)
                .setRequired(true)
        )
        .addStringOption((o) =>
            o
                .setName('answers')
                .setDescription(
                    '2–10 answers separated by |  e.g.  Pizza | Tacos | Sushi'
                )
                .setMaxLength(600)
                .setRequired(true)
        )
        .addIntegerOption((o) =>
            o
                .setName('hours')
                .setDescription(
                    'How long it runs (default 24, max 768 = 32 days)'
                )
                .setMinValue(1)
                .setMaxValue(768)
        )
        .addBooleanOption((o) =>
            o
                .setName('multiple')
                .setDescription('Let people pick more than one answer')
        ),
    botPermissions: [PermissionFlagsBits.SendPolls],
    parseAnswers,

    async execute(interaction) {
        const answers = parseAnswers(interaction.options.getString('answers'))
        if (answers.length < 2 || answers.length > 10) {
            return replyError(
                interaction,
                'Give **2–10** different answers separated by `|`, e.g. `Pizza | Tacos | Sushi`.'
            )
        }
        const tooLong = answers.find((a) => a.length > 55)
        if (tooLong) {
            return replyError(
                interaction,
                `Answers can be at most 55 characters — \`${tooLong.slice(0, 60)}\` is too long.`
            )
        }

        await interaction.reply({
            poll: {
                question: { text: interaction.options.getString('question') },
                answers: answers.map((text) => ({ text })),
                duration: interaction.options.getInteger('hours') ?? 24,
                allowMultiselect:
                    interaction.options.getBoolean('multiple') ?? false,
            },
        })
    },
}
