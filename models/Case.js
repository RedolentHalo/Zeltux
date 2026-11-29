// models/Case.js
// Unified moderation case record. Replaces the OnWEED `cases` SQLite table.
// One document per moderation action (warn / mute / kick / ban / unmute / unban / note).
const { Schema, model } = require('mongoose')

const CaseSchema = new Schema({
    guildId: { type: String, required: true, index: true },
    caseNumber: { type: Number, required: true },
    userId: { type: String, required: true, index: true },
    moderatorId: { type: String, required: true },
    type: {
        type: String,
        required: true,
        enum: ['warn', 'mute', 'unmute', 'kick', 'ban', 'unban', 'note'],
    },
    reason: { type: String, default: null },
    durationMs: { type: Number, default: null }, // null = permanent
    expiresAt: { type: Date, default: null }, // null = permanent
    status: {
        type: String,
        default: 'active',
        enum: ['active', 'removed', 'expired'],
        index: true,
    },
    hidden: { type: Boolean, default: false }, // = case delete (kept for audit)
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now },
})

// Per-guild sequential case number. Compound uniqueness so numbers don't collide across guilds.
CaseSchema.index({ guildId: 1, caseNumber: 1 }, { unique: true })
CaseSchema.index({ guildId: 1, userId: 1, status: 1, type: 1 })

module.exports = model('Case', CaseSchema)
