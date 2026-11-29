const { Events } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    userLine,
    snippet,
} = require('../../functions/logChannel')

module.exports = {
    name: Events.MessageUpdate,
    once: false,
    async execute(oldMessage, newMessage) {
        if (!newMessage.guild || oldMessage.partial || newMessage.partial)
            return
        if (!newMessage.author || newMessage.author.bot) return
        // Embed unfurls / pins also fire MessageUpdate — only log real text edits.
        if (oldMessage.content === newMessage.content) return
        const logChannel = await getLogChannel(newMessage.guild, 'messages')
        if (!logChannel) return

        await sendLog(logChannel, {
            color: 'warn',
            title: '✏️ Message edited',
            description: `${userLine(newMessage.author)} in ${newMessage.channel} · [Jump](${newMessage.url})`,
            fields: [
                { name: 'Before', value: snippet(oldMessage.content) },
                { name: 'After', value: snippet(newMessage.content) },
            ],
            thumbnailUrl: newMessage.author.displayAvatarURL({ size: 128 }),
            footerText: `Message ID: ${newMessage.id}`,
        })
    },
}
