// functions/caseService.js
// Higher-level case operations that combine the Case model with side effects
// (logging, scheduling, escalation). Plain functions - imported by commands as needed.

const {
    createCase,
    getCaseByNumber,
    listCases,
    countActiveByType,
    getActiveCases,
    setCaseStatus,
    setActiveCasesStatus,
    hideCase,
} = require('../utils/caseUtils')
const { formatDuration, formatDurationCompact } = require('../utils/durations')

const TYPE_META = {
    warn: { label: 'Warn', color: 0xfbbf24 },
    mute: { label: 'Mute', color: 0x60a5fa },
    unmute: { label: 'Unmute', color: 0x34d399 },
    kick: { label: 'Kick', color: 0xf87171 },
    ban: { label: 'Ban', color: 0xef4444 },
    unban: { label: 'Unban', color: 0x34d399 },
    note: { label: 'Note', color: 0x9ca3af },
}

const metaFor = (type) => TYPE_META[type] ?? TYPE_META.note

/**
 * Shared hierarchy guard for member-targeting moderation commands.
 * @param {import('discord.js').ChatInputCommandInteraction} interaction
 * @param {import('discord.js').GuildMember|null} target  null = user is not in the server
 * @param {string} verb  e.g. "ban"
 * @param {boolean} [botCan]  the discord.js capability flag (member.bannable / kickable / moderatable / manageable)
 * @returns {string|null} error text, or null when the action is allowed
 */
function checkTarget(interaction, target, verb, botCan = true) {
    const { guild, user, client } = interaction
    if (!target) return null
    if (target.id === user.id) return `You can't ${verb} yourself.`
    if (target.id === client.user.id) return `I can't ${verb} myself.`
    if (target.id === guild.ownerId)
        return `You can't ${verb} the server owner.`
    const mod = interaction.member
    if (
        user.id !== guild.ownerId &&
        mod?.roles?.highest &&
        target.roles.highest.comparePositionTo(mod.roles.highest) >= 0
    ) {
        return `You can't ${verb} <@${target.id}> — their highest role is equal to or above yours.`
    }
    if (!botCan) {
        return `I can't ${verb} <@${target.id}> — their highest role is equal to or above mine, or I'm missing the permission.`
    }
    return null
}

module.exports = {
    createCase,
    getCaseByNumber,
    listCases,
    countActiveByType,
    getActiveCases,
    setCaseStatus,
    setActiveCasesStatus,
    hideCase,
    metaFor,
    checkTarget,
    formatDuration,
    formatDurationCompact,
    TYPE_META,
}
