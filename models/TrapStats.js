// models/TrapStats.js
// Do-not-type trap counters (caught / muted / kicked / banned) per guild.
// Replaces the OnWEED `trap_stats` SQLite table.
const { Schema, model } = require('mongoose')

const TrapStatsSchema = new Schema({
    guildId: { type: String, required: true, index: true },
    key: {
        type: String,
        required: true,
        enum: ['caught', 'muted', 'kicked', 'banned'],
    },
    count: { type: Number, default: 0 },
})

TrapStatsSchema.index({ guildId: 1, key: 1 }, { unique: true })

module.exports = model('TrapStats', TrapStatsSchema)
