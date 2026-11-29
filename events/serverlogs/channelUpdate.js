const { Events, PermissionsBitField, OverwriteType } = require('discord.js')
const { getLogChannel, sendLog } = require('../../functions/logChannel')

const permList = (bits) =>
    new PermissionsBitField(bits)
        .toArray()
        .map((p) => `\`${p}\``)
        .join(', ')
const target = (ow) =>
    ow.type === OverwriteType.Member ? `<@${ow.id}>` : `<@&${ow.id}>`
const beforeAfter = (name, before, after) => [
    { name: `${name} (before)`, value: String(before), inline: true },
    { name: `${name} (after)`, value: String(after), inline: true },
]

/** Pure diff of two channel snapshots → log fields (exported for tests). */
function diffChannel(oldChannel, newChannel) {
    const fields = []
    if (oldChannel.name !== newChannel.name)
        fields.push(...beforeAfter('Name', oldChannel.name, newChannel.name))
    if ((oldChannel.topic ?? null) !== (newChannel.topic ?? null)) {
        fields.push({
            name: 'Topic',
            value: `${oldChannel.topic || '*None*'}\n→ ${newChannel.topic || '*None*'}`,
        })
    }
    if (Boolean(oldChannel.nsfw) !== Boolean(newChannel.nsfw)) {
        fields.push(
            ...beforeAfter(
                'NSFW',
                oldChannel.nsfw ? 'On' : 'Off',
                newChannel.nsfw ? 'On' : 'Off'
            )
        )
    }
    if (oldChannel.rateLimitPerUser !== newChannel.rateLimitPerUser) {
        fields.push(
            ...beforeAfter(
                'Slowmode',
                `${oldChannel.rateLimitPerUser ?? 0}s`,
                `${newChannel.rateLimitPerUser ?? 0}s`
            )
        )
    }
    if (oldChannel.bitrate !== newChannel.bitrate) {
        fields.push(
            ...beforeAfter(
                'Bitrate',
                `${(oldChannel.bitrate ?? 0) / 1000} kbps`,
                `${(newChannel.bitrate ?? 0) / 1000} kbps`
            )
        )
    }
    if (oldChannel.userLimit !== newChannel.userLimit) {
        // userLimit is a number — embeds used to reject it outright.
        fields.push(
            ...beforeAfter(
                'User limit',
                oldChannel.userLimit || 'Unlimited',
                newChannel.userLimit || 'Unlimited'
            )
        )
    }
    if (oldChannel.parentId !== newChannel.parentId) {
        fields.push(
            ...beforeAfter(
                'Category',
                oldChannel.parent?.name ?? 'None',
                newChannel.parent?.name ?? 'None'
            )
        )
    }

    const oldPerms = oldChannel.permissionOverwrites?.cache
    const newPerms = newChannel.permissionOverwrites?.cache
    if (oldPerms && newPerms) {
        const lines = []
        for (const ow of newPerms.values()) {
            const prev = oldPerms.get(ow.id)
            const oldAllow = prev?.allow.bitfield ?? 0n
            const oldDeny = prev?.deny.bitfield ?? 0n
            if (
                prev &&
                oldAllow === ow.allow.bitfield &&
                oldDeny === ow.deny.bitfield
            )
                continue
            const parts = []
            const allowed = permList(ow.allow.bitfield & ~oldAllow)
            const denied = permList(ow.deny.bitfield & ~oldDeny)
            const cleared = permList(
                (oldAllow | oldDeny) & ~(ow.allow.bitfield | ow.deny.bitfield)
            )
            if (allowed) parts.push(`✅ ${allowed}`)
            if (denied) parts.push(`⛔ ${denied}`)
            if (cleared) parts.push(`➖ ${cleared}`)
            lines.push(
                `${target(ow)}${prev ? '' : ' (new)'}: ${parts.join(' · ') || 'no changes'}`
            )
        }
        for (const ow of oldPerms.values()) {
            if (!newPerms.has(ow.id))
                lines.push(`${target(ow)}: overwrite removed`)
        }
        if (lines.length)
            fields.push({
                name: 'Permission overwrites',
                value: lines.join('\n'),
            })
    }
    return fields
}

module.exports = {
    name: Events.ChannelUpdate,
    once: false,
    async execute(oldChannel, newChannel) {
        if (!newChannel.guild) return
        const fields = diffChannel(oldChannel, newChannel)
        if (!fields.length) return // position shuffles etc.

        const logChannel = await getLogChannel(
            newChannel.guild,
            'channelEvents'
        )
        if (!logChannel) return

        await sendLog(logChannel, {
            color: 'warn',
            title: '📝 Channel updated',
            description: `${newChannel} — **${newChannel.name}**`,
            fields,
            footerText: `Channel ID: ${newChannel.id}`,
        })
    },
    diffChannel,
}
