const { Events } = require('discord.js')
const { getLogChannel, sendLog } = require('../../functions/logChannel')

module.exports = {
    name: Events.ThreadDelete,
    once: false,
    async execute(thread) {
        if (!thread.guild) return
        const logChannel = await getLogChannel(thread.guild, 'threadEvents')
        if (!logChannel) return

        await sendLog(logChannel, {
            color: 'error',
            title: '🗑️ Thread deleted',
            description: `**${thread.name}**`,
            fields: [
                {
                    name: 'In',
                    value: thread.parentId
                        ? `<#${thread.parentId}>`
                        : 'Unknown',
                    inline: true,
                },
            ],
            footerText: `Thread ID: ${thread.id}`,
        })
    },
}
