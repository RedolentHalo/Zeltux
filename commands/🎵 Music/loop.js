const { SlashCommandBuilder } = require('discord.js')
const { replySuccess, replyError } = require('../../utils/embeds')
const { sameVoiceError } = require('../../utils/musicAccess')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('loop')
        .setDescription('Set the loop mode')
        .addStringOption((option) =>
            option
                .setName('mode')
                .setDescription('Loop mode')
                .setRequired(true)
                .addChoices(
                    { name: 'Off', value: 'off' },
                    { name: 'Track', value: 'track' },
                    { name: 'Queue', value: 'queue' }
                )
        ),
    async execute(interaction) {
        const player = interaction.client.lavalink.players.get(
            interaction.guild.id
        )
        if (!player) return replyError(interaction, 'Nothing is playing!')

        const vcError = sameVoiceError(interaction, player)
        if (vcError) return replyError(interaction, vcError)

        const mode = interaction.options.getString('mode')
        await player.setRepeatMode(mode)

        return replySuccess(interaction, `🔄 Loop mode set to **${mode}**`, {
            ephemeral: false,
        })
    },
}
