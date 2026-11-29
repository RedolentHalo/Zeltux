const { Events, AuditLogEvent } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    findAuditEntry,
    userLine,
} = require('../../functions/logChannel')

// Needs the GuildModeration intent to fire at all.
module.exports = {
    name: Events.GuildBanRemove,
    once: false,
    async execute(ban) {
        const logChannel = await getLogChannel(ban.guild, 'memberEvents')
        if (!logChannel) return

        const entry = await findAuditEntry(
            ban.guild,
            AuditLogEvent.MemberBanRemove,
            ban.user.id
        )
        await sendLog(logChannel, {
            color: 'success',
            title: '🕊️ Member unbanned',
            description: `${userLine(ban.user)}\n**${ban.user.tag}**`,
            fields: [
                {
                    name: 'By',
                    value: entry?.executor
                        ? `<@${entry.executor.id}>`
                        : 'Unknown',
                    inline: true,
                },
            ],
            thumbnailUrl: ban.user.displayAvatarURL({ size: 128 }),
            footerText: `User ID: ${ban.user.id}`,
        })
    },
}
