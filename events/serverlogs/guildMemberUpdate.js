const { Events } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    userLine,
} = require('../../functions/logChannel')

module.exports = {
    name: Events.GuildMemberUpdate,
    once: false,
    async execute(oldMember, newMember) {
        // Uncached old member: nickname unknown, so nothing to diff.
        if (oldMember.partial || oldMember.nickname === newMember.nickname)
            return
        const logChannel = await getLogChannel(newMember.guild, 'nicknames')
        if (!logChannel) return

        await sendLog(logChannel, {
            color: 'info',
            title: '✏️ Nickname changed',
            description: userLine(newMember.user),
            fields: [
                {
                    name: 'Before',
                    value: oldMember.nickname ?? '*None*',
                    inline: true,
                },
                {
                    name: 'After',
                    value: newMember.nickname ?? '*None*',
                    inline: true,
                },
            ],
            thumbnailUrl: newMember.user.displayAvatarURL({ size: 128 }),
            footerText: `User ID: ${newMember.id}`,
        })
    },
}
