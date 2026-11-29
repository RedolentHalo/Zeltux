const { SlashCommandBuilder } = require('discord.js')
const { replyContainer, editReplyAction } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription("Displays the bot's API and client ping."),

    async execute(interaction) {
        // CV2-SAFE FLOW: the placeholder reply is itself a Components V2
        // container. Sending a legacy `content: 'Pinging...'` message first
        // and then editing it into a CV2 container triggers Discord API error
        // 50035 (content cannot be used with MessageFlags.IS_COMPONENTS_V2),
        // because the legacy content field persists across the edit.
        // Round-trip of the reply itself. (The returned InteractionResponse's
        // createdTimestamp is the interaction's own snowflake, so diffing it
        // against interaction.createdTimestamp always gave ~0 ms.)
        const start = Date.now()
        await replyContainer(interaction, {
            color: 'neutral',
            description: '🏓 Pinging...',
            ephemeral: false,
        })

        const clientPing = Date.now() - start

        // ws.ping is -1 before the first heartbeat completes.
        const rawApiPing = interaction.client.ws.ping
        const apiPing =
            Number.isFinite(rawApiPing) && rawApiPing >= 0
                ? Math.round(rawApiPing)
                : null

        await editReplyAction(interaction, {
            color: 'success',
            title: '🏓 Pong!',
            fields: [
                {
                    name: '📡 Gateway',
                    value:
                        apiPing !== null ? `**${apiPing} ms**` : '`Measuring…`',
                    inline: true,
                },
                {
                    name: '⏱️ Round-trip',
                    value: `**${clientPing} ms**`,
                    inline: true,
                },
                {
                    name: '🩺 Health',
                    inline: true,
                    value:
                        apiPing === null
                            ? '`Heartbeat still starting…`'
                            : apiPing < 100
                              ? '🟢 Excellent'
                              : apiPing < 250
                                ? '🟡 Good'
                                : '🔴 Elevated latency',
                },
            ],
            thumbnailUrl: interaction.client.user.displayAvatarURL({
                size: 128,
            }),
        })
    },
}
