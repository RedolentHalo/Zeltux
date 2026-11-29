const { MessageFlags } = require('discord.js')
const { buildContainer } = require('../../utils/embeds')

module.exports = {
    name: 'queueEnd',
    async execute(client, player) {
        player.collector?.stop()
        const channel = client.channels.cache.get(player.textChannelId)
        const { containers } = buildContainer({
            color: 'music',
            description:
                '🔇 The queue has ended. Add more songs to keep the party going!',
        })
        await channel
            ?.send({
                components: containers,
                flags: MessageFlags.IsComponentsV2,
            })
            .catch(() => {})
    },
}
