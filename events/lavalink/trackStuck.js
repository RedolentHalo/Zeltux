const { MessageFlags } = require('discord.js')
const { buildContainer } = require('../../utils/embeds')

module.exports = {
    name: 'trackStuck',
    // lavalink-client already advances the queue after this event (autoSkip),
    // so skipping here too would drop the next track as well.
    async execute(client, player, track, payload) {
        const channel = client.channels.cache.get(player.textChannelId)
        const { containers } = buildContainer({
            color: 'warn',
            description: `⚠️ **${track?.info?.title ?? 'The track'}** got stuck (${payload?.thresholdMs ?? '?'}ms) — skipping.`,
        })
        await channel
            ?.send({
                components: containers,
                flags: MessageFlags.IsComponentsV2,
            })
            .catch(() => {})
    },
}
