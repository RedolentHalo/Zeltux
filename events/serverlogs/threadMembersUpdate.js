const { Events } = require('discord.js')
const { getLogChannel, sendLog } = require('../../functions/logChannel')

const mentions = (ids) => {
    const shown = ids
        .slice(0, 20)
        .map((id) => `<@${id}>`)
        .join(', ')
    return ids.length > 20 ? `${shown} +${ids.length - 20} more` : shown
}

module.exports = {
    name: Events.ThreadMembersUpdate,
    once: false,
    async execute(addedMembers, removedMembers, thread) {
        // discord.js 14 passes (added, removed, thread) — not (old, new).
        if (!thread?.guild) return
        const added = [...(addedMembers?.keys() ?? [])]
        const removed = [...(removedMembers?.keys() ?? [])]
        if (!added.length && !removed.length) return

        const logChannel = await getLogChannel(thread.guild, 'threadEvents')
        if (!logChannel) return

        const fields = []
        if (added.length)
            fields.push({ name: 'Joined', value: mentions(added) })
        if (removed.length)
            fields.push({ name: 'Left', value: mentions(removed) })
        await sendLog(logChannel, {
            color: 'info',
            title: '🧵 Thread members updated',
            description: `${thread} — **${thread.name}**`,
            fields,
            footerText: `Thread ID: ${thread.id}`,
        })
    },
}
