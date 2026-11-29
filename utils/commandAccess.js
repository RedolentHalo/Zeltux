// utils/commandAccess.js
// Command access control — one place that decides whether a command may run.
//
// Two independent layers, checked on EVERY chat-input command invocation
// (before the command executes) and mirrored on autocomplete:
//
//   1. Guild module/command toggles (/modules) — per-server. Admins can
//      disable a whole module (music, fun, ...) or a single command
//      (/meme, /8ball, ...). Guild-only; never applies to owner-only
//      commands and never in DMs.
//
//   2. Bot-wide user restrictions (/restrict, bot owner only) — a user can
//      be blocked from specific commands or from everything ('*'). This is
//      the layer that travels with the user across guilds AND into DMs:
//      fun/minecraft/etc. commands work in any server and in DMs, so a
//      per-guild disable alone cannot stop an abusive user.
//
// Caching: guild module state rides utils/guildSettings' 60s TTL cache;
// user restrictions get their own 60s TTL cache, invalidated on every write.

const { replyWarn } = require('./embeds')
const { getSettings, updateSettings } = require('./guildSettings')
const UserRestriction = require('../models/UserRestriction')

// ---------------------------------------------------------------- modules --
// A "module" = one command folder. Keys are stable identifiers (never the
// folder's emoji part) and are what gets stored in the DB.
const MODULES = [
    {
        key: 'admin',
        label: 'Admin',
        emoji: '⚙️',
        folder: '⚙️ Admin',
        description: 'Bot/server administration',
    },
    {
        key: 'fun',
        label: 'Fun & Games',
        emoji: '🎉',
        folder: '🎈 Fun',
        description: 'Games, jokes and novelty commands',
    },
    {
        key: 'tickets',
        label: 'Tickets',
        emoji: '🎫',
        folder: '🎫 Tickets',
        description: 'Support ticket system',
    },
    {
        key: 'general',
        label: 'General',
        emoji: '🎮',
        folder: '🎮 General',
        description: 'Levels, leaderboard and general commands',
    },
    {
        key: 'music',
        label: 'Music',
        emoji: '🎵',
        folder: '🎵 Music',
        description: 'Music player and playback',
    },
    {
        key: 'moderation',
        label: 'Moderation',
        emoji: '🔨',
        folder: '🔨 Moderation',
        description: 'Moderation tools',
    },
    {
        key: 'utility',
        label: 'Utility',
        emoji: '🪛',
        folder: '🪛 Utility',
        description: 'Handy utility commands',
    },
    {
        key: 'minecraft',
        label: 'Minecraft',
        emoji: '🟩',
        folder: '🟩 Minecraft',
        description: 'Minecraft server/skin lookups',
    },
    {
        key: 'info',
        label: 'Information',
        emoji: 'ℹ️',
        folder: 'ℹ️ Info',
        description: 'Bot/server/user info',
    },
]

// The admin module contains /modules itself — disabling it would lock the
// server's managers out of ever re-enabling anything.
const LOCKED_MODULE_KEYS = ['admin']
const LOCKED_COMMAND_NAMES = ['modules']

/** Resolve the module a command folder belongs to ('⚙️ Admin' -> admin). */
function moduleFromFolder(folder) {
    if (!folder) return null
    const exact = MODULES.find((m) => m.folder === folder)
    if (exact) return exact
    // Emoji-less / renamed folders: compare the letters only.
    const stripped = String(folder)
        .replace(/[^\p{L}\p{N}\s&-]/gu, '')
        .trim()
        .toLowerCase()
    return (
        MODULES.find(
            (m) =>
                m.key === stripped ||
                m.label.toLowerCase() === stripped ||
                m.folder
                    .replace(/[^\p{L}\p{N}\s&-]/gu, '')
                    .trim()
                    .toLowerCase() === stripped
        ) ?? null
    )
}

/** Module registry entry by key ('fun') or label ('Fun & Games'). */
function moduleFromKey(keyOrLabel) {
    if (!keyOrLabel) return null
    const needle = String(keyOrLabel).trim().toLowerCase()
    return (
        MODULES.find(
            (m) => m.key === needle || m.label.toLowerCase() === needle
        ) ?? null
    )
}

// ------------------------------------------------------- guild block state --

/**
 * Read a guild's disabled modules/commands (60s-cached via guildSettings).
 * @returns {Promise<{disabledModules:string[], disabledCommands:string[]}>}
 */
async function getGuildBlocks(guildId) {
    const settings = await getSettings(guildId)
    return {
        disabledModules: settings?.modules?.disabledModules ?? [],
        disabledCommands: settings?.modules?.disabledCommands ?? [],
    }
}

/** Does this command hit the guild's module/command blocks? */
function guildBlockFor(blocks, command) {
    if (!blocks || !command) return null
    if (blocks.disabledCommands.includes(command.data?.name)) {
        return { scope: 'command', label: command.data?.name }
    }
    const mod = moduleFromFolder(command.category)
    if (mod && blocks.disabledModules.includes(mod.key)) {
        return { scope: 'module', label: mod.label }
    }
    return null
}

// ---------------------------------------------------- user restrictions ----
const RESTRICTION_TTL_MS = 60_000
const restrictionCache = new Map() // userId -> { data, expiresAt }

/** Cached read of a user's bot-wide restriction (null = unrestricted). */
async function getUserRestriction(userId) {
    const cached = restrictionCache.get(userId)
    if (cached && cached.expiresAt > Date.now()) return cached.data
    const data = await UserRestriction.findOne({ userId })
        .lean()
        .catch(() => null)
    restrictionCache.set(userId, {
        data,
        expiresAt: Date.now() + RESTRICTION_TTL_MS,
    })
    return data
}

function invalidateRestriction(userId) {
    restrictionCache.delete(userId)
}

/** Restriction hit for a command? ('*' hits everything except /restrict.) */
function restrictionFor(restriction, commandName) {
    if (!restriction?.commands?.length) return null
    const name = String(commandName ?? '')
    // /restrict itself is never blocked — otherwise a mis-typed 'all'
    // restriction could never be lifted (and only the owner runs it anyway).
    if (name === 'restrict') return null
    if (restriction.commands.includes('*')) return { all: true }
    if (restriction.commands.includes(name)) return { all: false }
    return null
}

/** Parse a commands spec ("all", "*", "meme, 8ball") into a stored array. */
function parseCommandsInput(raw) {
    const parts = String(raw ?? '')
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
    if (!parts.length) return []
    if (
        parts.some((p) => ['all', '*', 'everything'].includes(p.toLowerCase()))
    ) {
        return ['*']
    }
    return [...new Set(parts)].slice(0, 100)
}

async function restrictUser({ userId, commands, reason, setBy }) {
    await UserRestriction.findOneAndUpdate(
        { userId },
        {
            $set: {
                userId,
                commands,
                reason: reason ?? null,
                setBy: setBy ?? null,
            },
        },
        { upsert: true, new: true }
    )
    invalidateRestriction(userId)
}

async function unrestrictUser(userId) {
    await UserRestriction.deleteOne({ userId })
    invalidateRestriction(userId)
}

async function listRestrictions() {
    return UserRestriction.find().sort({ updatedAt: -1 }).lean()
}

// ---------------------------------------------------------------- the gate --

/**
 * Full access decision for a chat-input command invocation (guild or DM).
 * @returns {Promise<{allowed:boolean, message?:string, scope?:string}>}
 */
async function checkAccess(interaction, command) {
    const commandName = command?.data?.name

    // 1) Bot-wide user restriction — applies everywhere, including DMs.
    if (!command?.ownerOnly) {
        const restriction = await getUserRestriction(
            interaction.user?.id
        ).catch(() => null)
        const hit = restrictionFor(restriction, commandName)
        if (hit) {
            const reason = restriction.reason
                ? ` Reason: ${restriction.reason}`
                : ''
            return {
                allowed: false,
                scope: 'user',
                message: hit.all
                    ? `You are restricted from using this bot's commands.${reason}`
                    : `You are restricted from using \`/${commandName}\`${reason}`,
            }
        }
    }

    // 2) Guild module/command toggles — guild only, never for owner commands.
    if (interaction.guildId && !command?.ownerOnly) {
        const blocks = await getGuildBlocks(interaction.guildId).catch(
            () => null
        )
        const hit = guildBlockFor(blocks, command)
        if (hit) {
            return {
                allowed: false,
                scope: 'guild',
                message:
                    hit.scope === 'module'
                        ? `The **${hit.label}** module is disabled in this server.`
                        : `\`/${hit.label}\` is disabled in this server.`,
            }
        }
    }

    return { allowed: true }
}

/** Autocomplete twin of checkAccess (true = let the command autocomplete). */
async function autocompleteAllowed(interaction, command) {
    const access = await checkAccess(interaction, command)
    return access.allowed
}

/**
 * Send the "blocked" reply for a gated command. Never throws, so a failure
 * here can never leave the interaction hanging or crash the dispatcher.
 */
async function denyReply(interaction, message) {
    try {
        await replyWarn(interaction, message)
    } catch {
        try {
            if (interaction.replied || interaction.deferred) {
                await interaction.followUp({
                    content: message,
                    ephemeral: true,
                })
            } else {
                await interaction.reply({ content: message, ephemeral: true })
            }
        } catch {
            // Token gone — nothing to do.
        }
    }
}

// ------------------------------------------------------------- guild admin --

/** Set/clear a module's disabled state for a guild. */
async function setModuleDisabled(guildId, moduleKey, disabled) {
    const { disabledModules } = await getGuildBlocks(guildId)
    const key = moduleFromKey(moduleKey)?.key
    if (!key) throw new Error(`Unknown module: ${moduleKey}`)
    const next = disabled
        ? [...new Set([...disabledModules, key])]
        : disabledModules.filter((k) => k !== key)
    await updateSettings(guildId, { 'modules.disabledModules': next })
    return { key, disabled, list: next }
}

/** Set/clear a single command's disabled state for a guild. */
async function setCommandDisabled(guildId, commandName, disabled) {
    const { disabledCommands } = await getGuildBlocks(guildId)
    const next = disabled
        ? [...new Set([...disabledCommands, commandName])]
        : disabledCommands.filter((n) => n !== commandName)
    await updateSettings(guildId, { 'modules.disabledCommands': next })
    return { commandName, disabled, list: next }
}

module.exports = {
    MODULES,
    LOCKED_MODULE_KEYS,
    LOCKED_COMMAND_NAMES,
    moduleFromFolder,
    moduleFromKey,
    getGuildBlocks,
    guildBlockFor,
    getUserRestriction,
    restrictionFor,
    parseCommandsInput,
    restrictUser,
    unrestrictUser,
    listRestrictions,
    checkAccess,
    autocompleteAllowed,
    denyReply,
    setModuleDisabled,
    setCommandDisabled,
}
