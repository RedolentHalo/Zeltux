// models/InstallMessage.js
// Tracks panel / notice messages the bot keeps in channels (verify, trap, server-stats, voice panels).
// Lets the bot edit-in-place on refresh instead of reposting.
// Replaces the OnWEED `install_messages` SQLite table.
const { Schema, model } = require('mongoose')

const InstallMessageSchema = new Schema({
    guildId: { type: String, required: true, index: true },
    key: { type: String, required: true }, // 'verify' | 'trap' | 'server_stats' | 'voice_panel:<channelId>'
    channelId: { type: String, required: true },
    messageId: { type: String, required: true },
    updatedAt: { type: Date, default: Date.now },
})

InstallMessageSchema.index({ guildId: 1, key: 1 }, { unique: true })

module.exports = model('InstallMessage', InstallMessageSchema)
