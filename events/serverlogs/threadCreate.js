const { Events, ChannelType } = require('discord.js')
const { getLogChannel, sendLog } = require('../../functions/logChannel')

module.exports = {
    name: Events.ThreadCreate,
    once: false,
    async execute(thread, newlyCreated) {
        // Also fires when the bot is merely added to an existing thread.
        if (!newlyCreated || !thread.guild) return
        const logChannel = await getLogChannel(thread.guild, 'threadEvents')
        if (!logChannel) return

        await sendLog(logChannel, {
            color: 'success',
            title: '🧵 Thread created',
            description: `${thread} — **${thread.name}**`,
            fields: [
                {
                    name: 'In',
                    value: thread.parentId
                        ? `<#${thread.parentId}>`
                        : 'Unknown',
                    inline: true,
                },
                {
                    name: 'Type',
                    value: ChannelType[thread.type] ?? 'Unknown',
                    inline: true,
                },
                {
                    name: 'By',
                    value: thread.ownerId ? `<@${thread.ownerId}>` : 'Unknown',
                    inline: true,
                },
            ],
            footerText: `Thread ID: ${thread.id}`,
        })
    },
}
