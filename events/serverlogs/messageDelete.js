const { Events } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    userLine,
    snippet,
} = require('../../functions/logChannel')

module.exports = {
    name: Events.MessageDelete,
    once: false,
    async execute(message) {
        if (
            !message.guild ||
            message.partial ||
            !message.author ||
            message.author.bot
        )
            return
        const logChannel = await getLogChannel(message.guild, 'messages')
        if (!logChannel) return

        const fields = [{ name: 'Content', value: snippet(message.content) }]
        if (message.attachments?.size) {
            fields.push({
                name: 'Attachments',
                value: message.attachments.map((a) => a.name).join(', '),
            })
        }
        await sendLog(logChannel, {
            color: 'error',
            title: '🗑️ Message deleted',
            description: `${userLine(message.author)} in ${message.channel}`,
            fields,
            thumbnailUrl: message.author.displayAvatarURL({ size: 128 }),
            footerText: `Message ID: ${message.id}`,
        })
    },
}
