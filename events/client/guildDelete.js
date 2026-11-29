const { Events, MessageFlags } = require('discord.js')
const { logsChannelId } = require('../../config.json')
const { buildContainer } = require('../../utils/embeds')

// Bot-owner log of servers that removed the bot (optional: logsChannelId).
module.exports = {
    name: Events.GuildDelete,
    async execute(guild) {
        // An outage also emits guildDelete with available === false — that's not a removal.
        if (!logsChannelId || guild.available === false) return
        const logChannel = await guild.client.channels
            .fetch(logsChannelId)
            .catch(() => null)
        if (!logChannel?.isTextBased?.()) return

        const { containers } = buildContainer({
            color: 'error',
            title: '📤 Left a server',
            description: `**${guild.name}**`,
            thumbnailUrl: guild.iconURL({ size: 128 }) ?? undefined,
            fields: [
                {
                    name: 'Members',
                    value: `**${guild.memberCount ?? '?'}**`,
                    inline: true,
                },
                {
                    name: 'Owner',
                    value: `<@${guild.ownerId}> (\`${guild.ownerId}\`)`,
                    inline: true,
                },
                {
                    name: 'Created',
                    value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:R>`,
                    inline: true,
                },
            ],
            footerText: `Guild ID: ${guild.id} · now in ${guild.client.guilds.cache.size} servers`,
        })
        await logChannel
            .send({
                components: containers,
                flags: MessageFlags.IsComponentsV2,
                allowedMentions: { parse: [] },
            })
            .catch((err) =>
                console.error(
                    '[guildDelete] could not send leave log:',
                    err.message
                )
            )
    },
}
