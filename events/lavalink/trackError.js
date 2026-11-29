const { MessageFlags } = require('discord.js')
const { buildContainer } = require('../../utils/embeds')

module.exports = {
    name: 'trackError',
    async execute(client, player, track, payload) {
        const title = track?.info?.title ?? 'Unknown track'
        console.error(
            `Error with track ${title}:`,
            payload?.exception ?? payload
        )
        const channel = client.channels.cache.get(player.textChannelId)
        const { containers } = buildContainer({
            color: 'error',
            description: `❌ Couldn't play **${title}** — skipping to the next track.`,
        })
        await channel
            ?.send({
                components: containers,
                flags: MessageFlags.IsComponentsV2,
            })
            .catch(() => {})
    },
}
