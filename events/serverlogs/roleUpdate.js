const { Events, PermissionsBitField } = require('discord.js')
const { getLogChannel, sendLog } = require('../../functions/logChannel')

const permList = (bits) =>
    new PermissionsBitField(bits)
        .toArray()
        .map((p) => `\`${p}\``)
        .join(', ')

module.exports = {
    name: Events.GuildRoleUpdate,
    once: false,
    async execute(oldRole, newRole) {
        const fields = []
        if (oldRole.name !== newRole.name) {
            fields.push({
                name: 'Name',
                value: `**${oldRole.name}** → **${newRole.name}**`,
            })
        }
        if (oldRole.color !== newRole.color) {
            fields.push({
                name: 'Color',
                value: `\`${oldRole.hexColor}\` → \`${newRole.hexColor}\``,
            })
        }
        const oldBits = oldRole.permissions.bitfield
        const newBits = newRole.permissions.bitfield
        if (oldBits !== newBits) {
            // Show only the diff — the full lists blew past field limits.
            const added = permList(newBits & ~oldBits)
            const removed = permList(oldBits & ~newBits)
            if (added) fields.push({ name: 'Permissions added', value: added })
            if (removed)
                fields.push({ name: 'Permissions removed', value: removed })
        }
        if (!fields.length) return // position-only shuffles etc.

        const logChannel = await getLogChannel(newRole.guild, 'roleEvents')
        if (!logChannel) return

        await sendLog(logChannel, {
            color: 'warn',
            title: '🏷️ Role updated',
            description: `${newRole}`,
            fields,
            footerText: `Role ID: ${newRole.id}`,
        })
    },
}
