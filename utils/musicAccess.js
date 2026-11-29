// utils/musicAccess.js
// DJ role + skip-voting rules for the music player.
//
// Design:
//   - DJ role (per guild, set with /musicsettings djrole): members with the
//     role — or the ManageGuild permission — bypass skip-voting and may use
//     filters, stop, shuffle, volume, skipto at any time.
//   - Skip voting: when the voice channel has several human listeners and the
//     requester is not a DJ, a vote starts. ceil(listeners * threshold) votes
//     (unique, from humans in the bot's voice channel) are needed to skip. A
//     vote runs for VOTE_TIMEOUT_MS; only one vote per guild at a time.
//   - voteSkip disabled in settings (or fewer listeners than minUsers) means
//     /controls skip behaves like before — instant.

const {
    ButtonBuilder,
    ButtonStyle,
    ActionRowBuilder,
    MessageFlags,
    PermissionFlagsBits,
} = require('discord.js')
const { getMusicSettings, invalidate } = require('./guildSettings')
const { buildContainer, replyWarn } = require('./embeds')

const VOTE_TIMEOUT_MS = 60_000
const VOTE_CUSTOM_ID = 'vote_skip'

// guildId -> vote state
const activeVotes = new Map()

/** Human (non-bot) listeners in the bot's current voice channel. */
function listeners(interaction, player) {
    const channel = interaction.guild?.channels?.cache?.get?.(
        player.voiceChannelId
    )
    const members = channel?.members ?? new Map()
    return [...members.values()].filter((m) => !m.user?.bot)
}

/**
 * Does this member act as DJ? (DJ role configured + held, or ManageGuild.)
 * @param {import('discord.js').GuildMember} member
 * @param {{djRoleId?: string|null}} musicSettings
 */
function isDJ(member, musicSettings) {
    if (!member) return false
    if (
        musicSettings?.djRoleId &&
        member.roles?.cache?.has?.(musicSettings.djRoleId)
    )
        return true
    return Boolean(member.permissions?.has?.('ManageGuild'))
}

/**
 * Resolves the effective music settings (cached getter) for a guild.
 * Always returns a full shape so callers can destructure safely.
 */
async function musicContext(interaction) {
    const settings = (await getMusicSettings(interaction.guildId)) ?? {}
    return {
        djRoleId: settings.djRoleId ?? null,
        defaultVolume: Number.isFinite(settings.defaultVolume)
            ? settings.defaultVolume
            : 100,
        voteSkip: {
            enabled: settings.voteSkip?.enabled !== false,
            minUsers: settings.voteSkip?.minUsers ?? 3,
            threshold: settings.voteSkip?.threshold ?? 0.5,
        },
    }
}

/**
 * Decide whether a direct (non-voting) action is allowed.
 * Allowed for: DJ, or when the requester is effectively alone (0-1 humans).
 * @param {object} player lavalink player (needs voiceChannelId)
 * @param {{djRoleId?: string|null}} musicSettings
 * @param {number} [listenerCount] - humans currently listening (precomputed)
 */
function isPrivileged(interaction, player, musicSettings, listenerCount) {
    if (isDJ(interaction.member, musicSettings)) return true
    const count = listenerCount ?? listeners(interaction, player).length
    // "Alone with the bot" only counts when that one listener is the requester.
    if (count === 0) return true
    return (
        count === 1 &&
        interaction.member?.voice?.channelId === player.voiceChannelId
    )
}

/**
 * Why the bot can't join the member's voice channel, or null when it can.
 * Checks ViewChannel / Connect / Speak and the channel user limit.
 */
function voiceJoinError(interaction) {
    const channel = interaction.member?.voice?.channel
    if (!channel) return 'You need to join a voice channel first!'
    const me = interaction.guild?.members?.me
    const perms = me ? channel.permissionsFor(me) : null
    const missing = ['ViewChannel', 'Connect', 'Speak'].filter(
        (p) => !perms?.has(PermissionFlagsBits[p])
    )
    if (missing.length)
        return `I need the **${missing.join(', ')}** permission${missing.length > 1 ? 's' : ''} in <#${channel.id}>.`
    if (
        channel.userLimit > 0 &&
        channel.members.size >= channel.userLimit &&
        !channel.members.has(me.id) &&
        !perms.has(PermissionFlagsBits.MoveMembers)
    ) {
        return `<#${channel.id}> is full.`
    }
    return null
}

/** Error text when the member isn't in the player's voice channel, else null. */
function sameVoiceError(interaction, player) {
    const vc = interaction.member?.voice?.channelId
    if (!vc) return 'You need to join a voice channel first!'
    if (player?.voiceChannelId && vc !== player.voiceChannelId) {
        return `You need to be in <#${player.voiceChannelId}> to control the music.`
    }
    return null
}

/**
 * Search without creating a player (autocomplete / playlist edits): reuse the
 * guild's player when there is one, otherwise ask a connected node directly.
 */
async function searchTracks(client, guildId, query, requester) {
    const player = client.lavalink.players.get(guildId)
    if (player) return player.search(query, requester)
    const node = client.lavalink.nodeManager.leastUsedNodes()[0]
    if (!node) throw new Error('No Lavalink node is connected')
    return node.search(query, requester)
}

/**
 * Shared gate for "DJ-only when others are listening" actions
 * (filters / stop / shuffle / volume / skipto / seek).
 * @returns {Promise<{allowed: boolean, reason?: string, music: object}>}
 */
async function requireDJOrSolo(interaction, player) {
    const music = await musicContext(interaction)
    const humans = listeners(interaction, player)
    if (isPrivileged(interaction, player, music, humans.length)) {
        return { allowed: true, music }
    }
    return {
        allowed: false,
        music,
        reason:
            `🎧 ${humans.length} people are listening — this action is reserved for the DJ role ` +
            '(or when you are alone with the bot). Ask a DJ, or start a `/controls skip` vote instead.',
    }
}

/** Votes needed for the current listener count. */
function votesNeeded(listenerCount, threshold) {
    return Math.max(2, Math.ceil(listenerCount * threshold))
}

/** The vote message's single button, labelled with live progress. */
function voteRow(votes, needed) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder()
            .setCustomId(VOTE_CUSTOM_ID)
            .setLabel(`Skip (${votes}/${needed})`)
            .setEmoji('⏭️')
            .setStyle(ButtonStyle.Secondary)
    )
}

/** Vote message payload (Components V2); the button row only while open. */
function votePayload(vote, description, color = 'music', open = true) {
    const { containers } = buildContainer({
        color,
        title: '⏭️ Skip Vote',
        description,
    })
    return {
        components: open
            ? [...containers, voteRow(vote.voters.size, vote.needed)]
            : containers,
        flags: MessageFlags.IsComponentsV2,
    }
}

function endVote(vote) {
    vote.ended = true
    if (activeVotes.get(vote.guildId) === vote) activeVotes.delete(vote.guildId)
}

/** Resolve a passed vote: stop the collector, skip, update the message. */
async function resolveVote(vote) {
    endVote(vote)
    vote.collector?.stop?.('passed')
    // The vote was for a specific track — don't skip whatever plays now.
    const sameTrack = vote.player.queue.current?.encoded === vote.trackId
    if (sameTrack) await vote.player.skip(0, false).catch(() => {})
    await vote.message
        ?.edit(
            votePayload(
                vote,
                sameTrack
                    ? `✅ Vote passed **${vote.voters.size}/${vote.needed}** — skipped.`
                    : 'That track already ended — nothing to skip.',
                sameTrack ? 'success' : 'neutral',
                false
            )
        )
        .catch(() => {})
    return sameTrack
}

/**
 * Attempt a skip: instant for DJ/alone, otherwise start (or join) a vote.
 * @returns {Promise<{skipped: boolean, music: object, vote?: object, reply?: string}>}
 */
async function attemptSkip(interaction, player) {
    const music = await musicContext(interaction)
    const humans = listeners(interaction, player)

    // DJs and solo listeners skip immediately.
    if (isPrivileged(interaction, player, music, humans.length)) {
        await player.skip(0, false)
        return { skipped: true, music }
    }

    // Voting disabled in guild settings -> old instant-skip behaviour.
    if (!music.voteSkip.enabled) {
        await player.skip(0, false)
        return { skipped: true, music }
    }

    // Not enough listeners to justify a vote.
    if (humans.length < music.voteSkip.minUsers) {
        await player.skip(0, false)
        return { skipped: true, music }
    }

    // A vote is already running -> this user joins it with their command.
    let existing = activeVotes.get(interaction.guildId)
    // A vote left over from a previous track doesn't count for this one.
    if (existing && existing.trackId !== player.queue.current?.encoded) {
        existing.collector?.stop('stale')
        existing = null
    }
    if (existing && !existing.ended) {
        if (existing.voters.has(interaction.user.id)) {
            return {
                skipped: false,
                music,
                vote: existing,
                reply: `🗳️ Your vote is already counted (**${existing.voters.size}/${existing.needed}**).`,
            }
        }
        existing.voters.add(interaction.user.id)
        if (existing.voters.size >= existing.needed) {
            const skipped = await resolveVote(existing)
            return {
                skipped,
                music,
                vote: existing,
                reply: skipped
                    ? '✅ Vote passed — skipping the track.'
                    : 'That track already ended.',
            }
        }
        await existing.message
            ?.edit(votePayload(existing, existing.description))
            .catch(() => {})
        return {
            skipped: false,
            music,
            vote: existing,
            reply: `🗳️ Vote counted (**${existing.voters.size}/${existing.needed}**).`,
        }
    }

    return startSkipVote(interaction, player, humans.length, music)
}

/** Start a fresh skip vote in the interaction's channel. */
async function startSkipVote(interaction, player, listenerCount, music) {
    const needed = votesNeeded(listenerCount, music.voteSkip.threshold)
    const vote = {
        guildId: interaction.guildId,
        voters: new Set([interaction.user.id]),
        needed,
        description:
            `<@${interaction.user.id}> wants to skip **${player.queue.current?.info?.title ?? 'this track'}**.\n` +
            `**${needed}** of ${listenerCount} listeners must vote within 60s.`,
        trackId: player.queue.current?.encoded,
        message: null,
        player,
        ended: false,
        collector: null,
    }

    const message = await interaction.channel
        ?.send(votePayload(vote, vote.description))
        .catch(() => null)
    if (!message) {
        // Channel unwritable — fall back to a direct skip so the command
        // still works.
        await player.skip(0, false)
        return { skipped: true, music }
    }
    vote.message = message

    const collector = message.createMessageComponentCollector({
        time: VOTE_TIMEOUT_MS,
    })
    vote.collector = collector

    collector.on('collect', async (i) => {
        try {
            if (vote.ended) return
            // Voters must be humans in the bot's voice channel.
            const inVc =
                i.member?.voice?.channelId &&
                i.member.voice.channelId === player.voiceChannelId
            if (!inVc) {
                return replyWarn(
                    i,
                    "🗳️ Only listeners in the bot's voice channel can vote."
                ).catch(() => {})
            }
            if (vote.voters.has(i.user.id)) {
                return replyWarn(
                    i,
                    `🗳️ Your vote is already counted (**${vote.voters.size}/${vote.needed}**).`
                ).catch(() => {})
            }
            vote.voters.add(i.user.id)
            await i.deferUpdate().catch(() => {})
            if (vote.voters.size >= vote.needed) {
                await resolveVote(vote)
                return
            }
            await message
                .edit(votePayload(vote, vote.description))
                .catch(() => {})
        } catch (error) {
            console.error(
                '[musicAccess] vote collect failed:',
                error?.message ?? error
            )
        }
    })

    collector.on('end', async () => {
        if (vote.ended) return
        endVote(vote)
        await message
            .edit(
                votePayload(
                    vote,
                    '❌ Vote timed out — the track stays.',
                    'error',
                    false
                )
            )
            .catch(() => {})
    })

    activeVotes.set(interaction.guildId, vote)

    return {
        skipped: false,
        music,
        vote,
        reply: `🗳️ Skip vote started — **${needed}** of ${listenerCount} listeners needed. Click the button to vote.`,
    }
}

/**
 * Apply the guild's default player volume to a freshly created player.
 * @param {object} player lavalink player
 */
async function applyDefaultVolume(interaction, player) {
    try {
        const music = await musicContext(interaction)
        const volume = Math.max(
            0,
            Math.min(150, Math.round(music.defaultVolume))
        )
        if (volume !== 100 && player?.setVolume) {
            await player.setVolume(volume)
        }
        return volume
    } catch (error) {
        console.error(
            '[musicAccess] default volume failed:',
            error?.message ?? error
        )
        return 100
    }
}

module.exports = {
    isDJ,
    isPrivileged,
    requireDJOrSolo,
    attemptSkip,
    startSkipVote,
    musicContext,
    applyDefaultVolume,
    listeners,
    votesNeeded,
    voiceJoinError,
    sameVoiceError,
    searchTracks,
    invalidateMusicCache: invalidate,
    activeVotes,
    VOTE_TIMEOUT_MS,
}
