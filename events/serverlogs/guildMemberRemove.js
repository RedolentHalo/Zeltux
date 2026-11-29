const { Events } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    userLine,
} = require('../../functions/logChannel')

module.exports = {
    name: Events.GuildMemberRemove,
    once: false,
    async execute(member) {
        const logChannel = await getLogChannel(member.guild, 'memberEvents')
        if (!logChannel) return

        const fields = [
            {
                name: 'Members',
                value: `**${member.guild.memberCount}**`,
                inline: true,
            },
        ]
        if (member.joinedTimestamp) {
            fields.unshift({
                name: 'Joined',
                value: `<t:${Math.floor(member.joinedTimestamp / 1000)}:R>`,
                inline: true,
            })
        }
        await sendLog(logChannel, {
            color: 'error',
            title: '📤 Member left',
            description: `${userLine(member.user)}\n**${member.user.tag}**`,
            fields,
            thumbnailUrl: member.user.displayAvatarURL({ size: 128 }),
            footerText: `User ID: ${member.id}`,
        })
    },
}
