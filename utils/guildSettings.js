// utils/guildSettings.js
// Cached async getters and setters for per-guild ported-feature config.
// Reads from models/GuildSettings.js (MongoDB). 60-second in-memory TTL cache so we
// don't hit Mongo on every message in the trap channel or every voice state change.
//
// Usage:
//   const { getTrapSettings, getVerifySettings, getVoiceSettings, getServerStatsSettings, updateSettings } = require('../utils/guildSettings')
//   const trap = await getTrapSettings(guildId)           // { channelId, action, purgeMinutes }
//   await updateSettings(guildId, { 'trap.channelId': '123', 'trap.action': 'ban' })

const GuildSettings = require('../models/GuildSettings')

const TTL_MS = 60_000
const cache = new Map() // guildId -> { data, expiresAt }

/** Invalidate the cached settings for a guild (call after every update). */
function invalidate(guildId) {
    cache.delete(guildId)
}

/** Invalidate every cached guild (use on bot boot if needed). */
function invalidateAll() {
    cache.clear()
}

/**
 * Get the full per-guild settings document (or an empty default if none exists yet).
 * @param {string} guildId
 * @returns {Promise<object>}
 */
async function getSettings(guildId) {
    const cached = cache.get(guildId)
    if (cached && cached.expiresAt > Date.now()) return cached.data

    const doc = await GuildSettings.findOne({ guildId }).lean()
    // Default shape mirrors the schema so callers can safely do `settings.trap?.channelId`.
    const data = doc ?? {
        guildId,
        trap: { channelId: null, action: 'kick', purgeMinutes: 30 },
        verify: {
            channelId: null,
            roleId: null,
            roleName: 'Verified',
            gate: true,
        },
        voice: { lobbyChannelId: null },
        serverStats: { textChannelId: null, voiceChannelId: null },
        modules: { disabledModules: [], disabledCommands: [] },
        music: {
            djRoleId: null,
            defaultVolume: 100,
            voteSkip: { enabled: true, minUsers: 3, threshold: 0.5 },
        },
    }
    // Older documents created before the music section existed still control
    // playback — merge defaults so callers can safely do settings.music?.djRoleId.
    if (!data.music) {
        data.music = {
            djRoleId: null,
            defaultVolume: 100,
            voteSkip: { enabled: true, minUsers: 3, threshold: 0.5 },
        }
    } else if (!data.music.voteSkip) {
        data.music.voteSkip = { enabled: true, minUsers: 3, threshold: 0.5 }
    }
    // Same merge for the modules section (added with /modules).
    if (!data.modules) {
        data.modules = { disabledModules: [], disabledCommands: [] }
    } else {
        if (!Array.isArray(data.modules.disabledModules))
            data.modules.disabledModules = []
        if (!Array.isArray(data.modules.disabledCommands))
            data.modules.disabledCommands = []
    }
    cache.set(guildId, { data, expiresAt: Date.now() + TTL_MS })
    return data
}

/** Convenience getter: trap settings for a guild. */
const getTrapSettings = async (guildId) =>
    (await getSettings(guildId)).trap ?? {}

/** Convenience getter: verify settings for a guild. */
const getVerifySettings = async (guildId) =>
    (await getSettings(guildId)).verify ?? {}

/** Convenience getter: voice lobby settings for a guild. */
const getVoiceSettings = async (guildId) =>
    (await getSettings(guildId)).voice ?? {}

/** Convenience getter: server-stats settings for a guild. */
const getServerStatsSettings = async (guildId) =>
    (await getSettings(guildId)).serverStats ?? {}

/** Convenience getter: music (DJ role, default volume, skip-voting) settings. */
const getMusicSettings = async (guildId) =>
    (await getSettings(guildId)).music ?? {}

/** Convenience getter: command-module disable state for a guild. */
const getModuleSettings = async (guildId) =>
    (await getSettings(guildId)).modules ?? {
        disabledModules: [],
        disabledCommands: [],
    }

/**
 * Patch a guild's settings. `patch` is a shallow object whose keys may use dot notation
 * for nested fields, e.g. { 'trap.channelId': '123', 'trap.action': 'ban' }.
 *
 * For top-level field patches (trap/verify/voice/serverStats as whole sub-objects),
 * pass the full sub-object: { trap: { channelId, action, purgeMinutes } }.
 *
 * @param {string} guildId
 * @param {object} patch
 * @returns {Promise<object>} the updated settings doc (lean)
 */
async function updateSettings(guildId, patch) {
    // Build a $set object that handles both dotted keys and full sub-objects.
    const set = {}
    for (const [k, v] of Object.entries(patch)) {
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
            // Full sub-object: spread its keys with dot notation so partial updates merge.
            for (const [subK, subV] of Object.entries(v)) {
                set[`${k}.${subK}`] = subV
            }
        } else {
            set[k] = v
        }
    }
    const updated = await GuildSettings.findOneAndUpdate(
        { guildId },
        { $set: set },
        { upsert: true, new: true }
    ).lean()
    invalidate(guildId)
    return updated
}

/**
 * List every guild that has a particular feature configured.
 * Used by the stats auto-refresh loop to know which guilds to update.
 *
 * @param {string} featurePath - e.g. 'serverStats.textChannelId' or 'trap.channelId'
 * @returns {Promise<Array<object>>} array of GuildSettings docs with that field set
 */
async function listGuildsWithFeature(featurePath) {
    return GuildSettings.find({
        [featurePath]: { $ne: null, $exists: true },
    }).lean()
}

module.exports = {
    getSettings,
    getTrapSettings,
    getVerifySettings,
    getVoiceSettings,
    getServerStatsSettings,
    getMusicSettings,
    getModuleSettings,
    updateSettings,
    invalidate,
    invalidateAll,
    listGuildsWithFeature,
    TTL_MS,
}
