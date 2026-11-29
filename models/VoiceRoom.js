// models/VoiceRoom.js
// Dynamic voice channel: a personal room spawned from a lobby channel.
// Replaces the OnWEED `voice_channels` SQLite table.
const { Schema, model } = require('mongoose')

const VoiceRoomSchema = new Schema({
    guildId: { type: String, required: true, index: true },
    channelId: { type: String, required: true, unique: true },
    ownerId: { type: String, required: true, index: true },
    sequenceNumber: { type: Number, default: 0 },
    panelMessageId: { type: String, default: null },
    createdAt: { type: Date, default: Date.now },
})

module.exports = model('VoiceRoom', VoiceRoomSchema)
