const { Events, AuditLogEvent } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    findAuditEntry,
    userLine,
} = require('../../functions/logChannel')

// Needs the GuildModeration intent to fire at all.
module.exports = {
    name: Events.GuildBanAdd,
    once: false,
    async execute(ban) {
        const logChannel = await getLogChannel(ban.guild, 'memberEvents')
        if (!logChannel) return

        const entry = await findAuditEntry(
            ban.guild,
            AuditLogEvent.MemberBanAdd,
            ban.user.id
        )
        const fields = [
            {
                name: 'By',
                value: entry?.executor ? `<@${entry.executor.id}>` : 'Unknown',
                inline: true,
            },
        ]
        const reason = ban.reason ?? entry?.reason
        if (reason) fields.push({ name: 'Reason', value: reason })

        await sendLog(logChannel, {
            color: 'error',
            title: '🔨 Member banned',
            description: `${userLine(ban.user)}\n**${ban.user.tag}**`,
            fields,
            thumbnailUrl: ban.user.displayAvatarURL({ size: 128 }),
            footerText: `User ID: ${ban.user.id}`,
        })
    },
}
