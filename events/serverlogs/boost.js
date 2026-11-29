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
        const started = !oldMember.premiumSince && newMember.premiumSince
        const stopped = oldMember.premiumSince && !newMember.premiumSince
        if (!started && !stopped) return

        const logChannel = await getLogChannel(newMember.guild, 'boosts')
        if (!logChannel) return

        await sendLog(logChannel, {
            color: started ? 'boost' : 'error',
            title: started ? '💎 Server boosted' : '💔 Boost removed',
            description: `${userLine(newMember.user)}\n**Boosts:** ${newMember.guild.premiumSubscriptionCount ?? 0}`,
            thumbnailUrl: newMember.user.displayAvatarURL({ size: 128 }),
            footerText: `User ID: ${newMember.id}`,
        })
    },
}
