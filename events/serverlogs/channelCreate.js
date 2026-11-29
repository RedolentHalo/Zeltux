const { Events, ChannelType, AuditLogEvent } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    findAuditEntry,
} = require('../../functions/logChannel')

module.exports = {
    name: Events.ChannelCreate,
    once: false,
    async execute(channel) {
        if (!channel.guild) return
        const logChannel = await getLogChannel(channel.guild, 'channelEvents')
        if (!logChannel) return

        const entry = await findAuditEntry(
            channel.guild,
            AuditLogEvent.ChannelCreate,
            channel.id
        )
        await sendLog(logChannel, {
            color: 'success',
            title: '📁 Channel created',
            description: `${channel} — **${channel.name}**`,
            fields: [
                {
                    name: 'Type',
                    value: ChannelType[channel.type] ?? 'Unknown',
                    inline: true,
                },
                {
                    name: 'Category',
                    value: channel.parent?.name ?? 'None',
                    inline: true,
                },
                {
                    name: 'By',
                    value: entry?.executor
                        ? `<@${entry.executor.id}>`
                        : 'Unknown',
                    inline: true,
                },
            ],
            thumbnailUrl: entry?.executor?.displayAvatarURL({ size: 128 }),
            footerText: `Channel ID: ${channel.id}`,
        })
    },
}
