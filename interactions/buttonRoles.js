// interactions/buttonRoles.js
// Toggles self-assignable roles on button-role panels.
//
// Panel button customIds are `br-<guildId>-<timestamp>-<n>` (current) or
// `<guildId>-<timestamp>-<n>` (panels from the old wizard, still live in
// servers). Anything else returns false without touching the DB — this
// handler used to run a MongoDB query for every button click in the bot.

const ButtonRole = require('../models/ButtonRole')
const { replySuccess, replyError } = require('../utils/embeds')

const ID = 'buttonRoles'
const CUSTOM_ID = /^(?:br-)?(\d{17,20})-\d+-\d+$/

module.exports = handler
module.exports.ID = ID
module.exports.CUSTOM_ID = CUSTOM_ID

async function handler(interaction) {
    if (!interaction.isButton()) return false
    const match = CUSTOM_ID.exec(interaction.customId ?? '')
    if (!match || !interaction.inGuild()) return false
    // The guild is baked into the id: a panel can only act in its own server.
    if (match[1] !== interaction.guildId) return false

    const buttonId = interaction.customId
    const panel = await ButtonRole.findOne({
        guildId: interaction.guildId,
        'buttons.customId': buttonId,
    }).lean()
    if (!panel) {
        await replyError(
            interaction,
            'This role panel was deleted. Ask a server admin to remove the message.'
        )
        return true
    }

    const button = panel.buttons.find((b) => b.customId === buttonId)
    const role = interaction.guild.roles.cache.get(button?.roleId)
    if (!role) {
        await replyError(
            interaction,
            'The role for this button no longer exists. Ask a server admin to remove this button.'
        )
        return true
    }
    if (!role.editable || role.managed) {
        await replyError(
            interaction,
            `I can't assign **${role.name}** — it's managed by an integration or above my highest role.`
        )
        return true
    }

    const member = interaction.member
    try {
        if (member.roles.cache.has(role.id)) {
            await member.roles.remove(
                role,
                `Button role panel "${panel.panelName}"`
            )
            await replySuccess(
                interaction,
                `Removed **${role.name}**. Click again to get it back.`
            )
        } else {
            await member.roles.add(
                role,
                `Button role panel "${panel.panelName}"`
            )
            await replySuccess(
                interaction,
                `You got **${role.name}**! Click again to remove it.`
            )
        }
    } catch (error) {
        console.error('[buttonRoles] role toggle failed:', error.message)
        await replyError(
            interaction,
            `I couldn't update your roles. Make sure I have **Manage Roles** and my role is above **${role.name}**.`
        ).catch(() => {})
    }
    return true
}
