const { Events, AuditLogEvent } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    findAuditEntry,
} = require('../../functions/logChannel')

module.exports = {
    name: Events.GuildRoleDelete,
    once: false,
    async execute(role) {
        const logChannel = await getLogChannel(role.guild, 'roleEvents')
        if (!logChannel) return

        const entry = await findAuditEntry(
            role.guild,
            AuditLogEvent.RoleDelete,
            role.id
        )
        await sendLog(logChannel, {
            color: 'error',
            title: '🗑️ Role deleted',
            description: `**${role.name}**`,
            fields: [
                { name: 'Color', value: `\`${role.hexColor}\``, inline: true },
                {
                    name: 'By',
                    value: entry?.executor
                        ? `<@${entry.executor.id}>`
                        : 'Unknown',
                    inline: true,
                },
            ],
            thumbnailUrl: entry?.executor?.displayAvatarURL({ size: 128 }),
            footerText: `Role ID: ${role.id}`,
        })
    },
}
