// utils/leveling.js
// One place for all leveling logic. Same collections, same fields, same XP
// curve as before — only the logic changed, so existing data keeps working:
//
//   - Settings are created with defaults on first use. Before, a guild only got
//     a settings row from the guildCreate event, so every server that added the
//     bot earlier had leveling silently OFF (`!guildData?.levelingEnabled`).
//   - Settings are cached (60s) instead of read from Mongo on every message.
//   - XP is added with one atomic $inc (no lost updates, no duplicate-key crash
//     on a member's first message), and the level change is a conditional
//     update so two concurrent awards can't both apply the same level-up.
//   - Overflowing XP (e.g. left over from an old /leveladmin setlevel) is
//     normalized the next time the member earns XP or views /level.
//   - Reward roles are synced in one roles.add() call, only for roles the bot
//     can actually assign, and never abort the XP save.

const { PermissionFlagsBits } = require('discord.js')
const { GuildSettings, MemberData, LevelRoles } = require('../models/Level')

const SETTINGS_TTL_MS = 60_000
const settingsCache = new Map() // guildId -> { doc, expiresAt }

async function getLevelSettings(guildId) {
    const hit = settingsCache.get(guildId)
    if (hit && hit.expiresAt > Date.now()) return hit.doc
    const doc = await GuildSettings.findOneAndUpdate(
        { guildId },
        { $setOnInsert: { guildId } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean()
    settingsCache.set(guildId, { doc, expiresAt: Date.now() + SETTINGS_TTL_MS })
    return doc
}

async function updateLevelSettings(guildId, set) {
    const doc = await GuildSettings.findOneAndUpdate(
        { guildId },
        { $set: set },
        {
            upsert: true,
            new: true,
            setDefaultsOnInsert: true,
            runValidators: true,
        }
    ).lean()
    settingsCache.set(guildId, { doc, expiresAt: Date.now() + SETTINGS_TTL_MS })
    return doc
}

/** XP needed to go from `level` to `level + 1` (unchanged formula). */
function xpForLevel(level, s) {
    const need =
        level <= 1 ? s.startingXp : s.startingXp + (level - 1) * s.xpPerLevel
    return Math.max(1, Number(need) || 1)
}

/** Total XP earned to reach the start of `level` (used to keep totalXp honest). */
function totalXpForLevel(level, s) {
    let total = 0
    for (let l = 1; l < Math.min(level, 10_000); l++) total += xpForLevel(l, s)
    return total
}

/** Carry overflow XP into levels. Pure. */
function applyLevelUps(level, xp, s) {
    let guard = 0
    while (xp >= xpForLevel(level, s) && guard++ < 1000) {
        xp -= xpForLevel(level, s)
        level++
    }
    return { level, xp }
}

/** Same economy as before: 5–14 XP × rate per award. */
function rollXp(s) {
    return Math.max(
        1,
        Math.round((Math.floor(Math.random() * 10) + 5) * (s.xpRate || 1))
    )
}

async function incrementXp(guildId, userId, amount) {
    const run = () =>
        MemberData.findOneAndUpdate(
            { guildId, userId },
            { $inc: { xp: amount, totalXp: amount } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        ).lean()
    try {
        return await run()
    } catch (err) {
        if (err?.code === 11000) return run() // two first-messages raced the unique index
        throw err
    }
}

/**
 * Apply level-ups for a member doc if its XP overflows. Conditional on the
 * level not having changed underneath us. Returns { level, xp, oldLevel, leveledUp }.
 */
async function settleLevel(doc, s) {
    const oldLevel = doc.level ?? 1
    const next = applyLevelUps(oldLevel, doc.xp ?? 0, s)
    if (next.level === oldLevel)
        return { oldLevel, level: oldLevel, xp: doc.xp ?? 0, leveledUp: false }
    const res = await MemberData.updateOne(
        { _id: doc._id, level: oldLevel },
        { $set: { level: next.level }, $inc: { xp: next.xp - (doc.xp ?? 0) } }
    )
    if (!res.modifiedCount)
        return { oldLevel, level: oldLevel, xp: doc.xp ?? 0, leveledUp: false }
    return { oldLevel, level: next.level, xp: next.xp, leveledUp: true }
}

/** Atomically add XP and settle levels. */
async function addXp(guildId, userId, amount, s) {
    const doc = await incrementXp(guildId, userId, amount)
    return settleLevel(doc, s)
}

/** Admin: set an exact level (progress reset, totalXp kept consistent). */
function setMemberLevel(guildId, userId, level, s) {
    level = Math.max(1, Math.min(10_000, level))
    return MemberData.findOneAndUpdate(
        { guildId, userId },
        { $set: { level, xp: 0, totalXp: totalXpForLevel(level, s) } },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    ).lean()
}

/** 1 + members strictly ahead (ties share a rank). */
async function getRank(guildId, level, xp) {
    const ahead = await MemberData.countDocuments({
        guildId,
        $or: [{ level: { $gt: level } }, { level, xp: { $gt: xp } }],
    })
    return ahead + 1
}

/**
 * Give the member every reward role at or below `level`; with removeAbove,
 * also strip rewards above it (after an admin lowers their level).
 * Returns the roles newly added. Never throws.
 */
async function syncLevelRoles(member, level, { removeAbove = false } = {}) {
    try {
        const me = member.guild.members.me
        if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) return []
        const rewards = await LevelRoles.find({
            guildId: member.guild.id,
        }).lean()
        if (!rewards.length) return []

        const assignable = (r) =>
            r &&
            !r.managed &&
            r.id !== member.guild.id &&
            me.roles.highest.comparePositionTo(r) > 0
        const resolve = (list) =>
            list
                .map((r) => member.guild.roles.cache.get(r.roleId))
                .filter(assignable)

        const toAdd = resolve(rewards.filter((r) => r.level <= level)).filter(
            (r) => !member.roles.cache.has(r.id)
        )
        const toRemove = removeAbove
            ? resolve(rewards.filter((r) => r.level > level)).filter((r) =>
                  member.roles.cache.has(r.id)
              )
            : []

        if (toAdd.length)
            await member.roles.add(toAdd, `Level reward (level ${level})`)
        if (toRemove.length)
            await member.roles.remove(
                toRemove,
                `Level reward removed (level ${level})`
            )
        return toAdd
    } catch (err) {
        console.error(
            `[leveling] role sync failed in ${member.guild?.id}:`,
            err.message
        )
        return []
    }
}

module.exports = {
    getLevelSettings,
    updateLevelSettings,
    xpForLevel,
    totalXpForLevel,
    applyLevelUps,
    rollXp,
    addXp,
    settleLevel,
    setMemberLevel,
    getRank,
    syncLevelRoles,
}
