const { SlashCommandBuilder } = require('discord.js')
const { replySuccess, replyError } = require('../../utils/embeds')
const { sameVoiceError } = require('../../utils/musicAccess')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('autoplay')
        .setDescription(
            'Toggle autoplay to play recommended tracks when the queue is empty.'
        ),
    async execute(interaction) {
        const player = interaction.client.lavalink.players.get(
            interaction.guild.id
        )

        if (!player?.queue.current) {
            return replyError(interaction, 'Nothing is playing!')
        }

        const vcError = sameVoiceError(interaction, player)
        if (vcError) return replyError(interaction, vcError)

        const source = player.queue.current.info.sourceName
        if (source !== 'youtube' && source !== 'youtubemusic') {
            return replyError(
                interaction,
                `Autoplay doesn't support the source \`${source}\`.`
            )
        }

        const enabled = !player.get('autoplay')
        player.set('autoplay', enabled)

        return replySuccess(
            interaction,
            `🔁 Autoplay is now **${enabled ? 'enabled' : 'disabled'}**.`,
            { ephemeral: false }
        )
    },
}
