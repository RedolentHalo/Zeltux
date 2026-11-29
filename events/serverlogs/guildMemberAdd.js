const { Events } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    userLine,
} = require('../../functions/logChannel')

module.exports = {
    name: Events.GuildMemberAdd,
    once: false,
    async execute(member) {
        const logChannel = await getLogChannel(member.guild, 'memberEvents')
        if (!logChannel) return

        const created = Math.floor(member.user.createdTimestamp / 1000)
        await sendLog(logChannel, {
            color: 'success',
            title: '📥 Member joined',
            description: `${userLine(member.user)}\n**${member.user.tag}**`,
            fields: [
                {
                    name: 'Account created',
                    value: `<t:${created}:R>`,
                    inline: true,
                },
                {
                    name: 'Members',
                    value: `**${member.guild.memberCount}**`,
                    inline: true,
                },
            ],
            thumbnailUrl: member.user.displayAvatarURL({ size: 128 }),
            footerText: `User ID: ${member.id}`,
        })
    },
}
