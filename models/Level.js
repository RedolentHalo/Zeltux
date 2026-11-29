const mongoose = require('mongoose')

const guildSettingsSchema = new mongoose.Schema({
    guildId: { type: String, required: true, unique: true },
    xpRate: { type: Number, default: 1 },
    levelUpChannelId: { type: String, default: null },
    levelingEnabled: { type: Boolean, default: true },
    startingXp: { type: Number, default: 1000 },
    xpPerLevel: { type: Number, default: 500 },

    // --- anti-spam (admin-configurable via /leveladmin antispam) ---
    // Seconds between XP-awarding messages per member.
    xpCooldownSeconds: { type: Number, default: 60, min: 3, max: 600 },
    // A message must be at least this many characters to earn XP.
    xpMinLength: { type: Number, default: 5, min: 0, max: 500 },
    // Max XP-awarding messages per rolling hour per member (0 = unlimited).
    xpHourlyCap: { type: Number, default: 45, min: 0, max: 1000 },
    // Repeating recent messages earns no XP.
    xpNoDuplicates: { type: Boolean, default: true },
})

const memberDataSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    userId: { type: String, required: true },
    level: { type: Number, default: 1 },
    xp: { type: Number, default: 0 },
    totalXp: { type: Number, default: 0 },
})

memberDataSchema.index({ guildId: 1, userId: 1 }, { unique: true })

const levelRoleSchema = new mongoose.Schema({
    guildId: { type: String, required: true },
    level: { type: Number, required: true },
    roleId: { type: String, required: true },
})

levelRoleSchema.index({ guildId: 1, level: 1 }, { unique: true })

const GuildSettings = mongoose.model('GuildSettings', guildSettingsSchema)
const MemberData = mongoose.model('MemberData', memberDataSchema)
const LevelRoles = mongoose.model('LevelRoles', levelRoleSchema)

module.exports = {
    GuildSettings,
    MemberData,
    LevelRoles,
}
