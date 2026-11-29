// models/GuildSettings.js
// Per-guild configuration for the ported features (trap / verify / voice / serverStats).
// One document per guild - the bot is multi-server so every per-guild setting lives here,
// NOT in config.json. config.json keeps only truly global things (token, MongoDBURI,
// lavalink, transcriptWorker URL/token).
//
// NOTE: the mongoose model name is 'GuildFeatureConfig', NOT 'GuildSettings', because
// Zeltux's existing models/Level.js already registers a mongoose model called 'GuildSettings'
// for the leveling system. Two models with the same name cause OverwriteModelError.
// The filename stays GuildSettings.js for clarity - only the internal mongoose name differs.
//
// Access via utils/guildSettings.js (cached getters), not directly.

const { Schema, model } = require('mongoose')

const GuildSettingsSchema = new Schema({
    guildId: { type: String, required: true, unique: true, index: true },

    trap: {
        channelId: { type: String, default: null },
        action: {
            type: String,
            default: 'kick',
            enum: ['kick', 'ban', 'mute', 'alert'],
        },
        purgeMinutes: { type: Number, default: 30 },
    },

    verify: {
        channelId: { type: String, default: null },
        roleId: { type: String, default: null },
        roleName: { type: String, default: 'Verified' },
        gate: { type: Boolean, default: true },
    },

    voice: {
        lobbyChannelId: { type: String, default: null },
    },

    serverStats: {
        textChannelId: { type: String, default: null },
        voiceChannelId: { type: String, default: null },
    },

    // Command access control (see utils/commandAccess.js and /modules).
    // `disabledModules` holds module KEYS ('fun', 'music', ...),
    // `disabledCommands` holds plain command names.
    modules: {
        disabledModules: [{ type: String }],
        disabledCommands: [{ type: String }],
    },

    // Music player defaults. Accessed via getMusicSettings() in utils/guildSettings.js.
    music: {
        // Members with this role bypass skip-voting and always may use filters.
        djRoleId: { type: String, default: null },
        // Volume applied when a player is created (0-150, 100 = lavalink default).
        defaultVolume: { type: Number, default: 100, min: 0, max: 150 },
        // Skip-voting for non-DJ members when the voice channel is busy.
        voteSkip: {
            enabled: { type: Boolean, default: true },
            // Votes only kick in when at least this many humans are listening.
            minUsers: { type: Number, default: 3, min: 1, max: 100 },
            // Fraction of listeners that must vote (0.1-1; 0.5 = majority).
            threshold: { type: Number, default: 0.5, min: 0.1, max: 1 },
        },
    },
})

module.exports = model('GuildFeatureConfig', GuildSettingsSchema)
