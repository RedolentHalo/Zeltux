// utils/lyrics.js
// Shared lyrics helpers used by the /lyrics command and the trackStart
// now-playing embed. Built around lavalink-client v2's LyricsResult shape:
//   { sourceName, provider, text, lines: [{ timestamp, duration, line, plugin }] }
//
// The line TEXT lives in `.line` (not `.text`). skipTrackSource=true skips the
// track's own source (YouTube etc.), which is the main provider of TIMESTAMPED
// lyrics — so callers should try WITH the track source first.

// ────────────────────────────────────────────────────────────────────────────
// FETCHING
// ────────────────────────────────────────────────────────────────────────────

/**
 * Fetch lyrics via lavalink-client. Tries the track source first (best chance
 * of timestamped/synced lyrics), then retries without it as a fallback.
 * @param {object} player  lavalink-client Player
 * @param {object} track    lavalink-client Track
 * @returns {Promise<object|null>} LyricsResult or null
 */
async function fetchLyrics(player, track) {
    let result = null

    try {
        result = await player.getLyrics(track)
    } catch (err) {
        console.error('[LYRICS] primary lookup failed:', err?.message)
    }

    const usable =
        result &&
        ((Array.isArray(result.lines) && result.lines.length > 0) ||
            String(result?.text || '').trim().length > 0)

    if (!usable) {
        try {
            result = await player.getLyrics(track, true)
        } catch (err) {
            console.error('[LYRICS] fallback lookup failed:', err?.message)
        }
    }

    return result
}

// ────────────────────────────────────────────────────────────────────────────
// PARSING
// ────────────────────────────────────────────────────────────────────────────

/**
 * Parse a single LRC line. Always returns an array (empty when there is no
 * timestamp or no text), so callers can safely spread the result.
 *   "[00:12.34] hello" -> [{ timestamp: 12340, text: 'hello' }]
 *   "[00:01.00][00:05.00] x" -> [{ timestamp:1000, text:'x' }, { timestamp:5000, text:'x' }]
 *   "plain line" -> []
 */
function parseLrcLine(raw) {
    const line = String(raw)
    const stampRe = /\[(\d{1,2}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g
    const stamps = []
    let match
    while ((match = stampRe.exec(line)) !== null) {
        const minutes = parseInt(match[1], 10)
        const seconds = parseInt(match[2], 10)
        const fracRaw = match[3] || '0'
        const frac = parseInt(fracRaw.padEnd(3, '0').slice(0, 3), 10)
        stamps.push(minutes * 60000 + seconds * 1000 + frac)
    }
    if (!stamps.length) return []

    const text = line.replace(stampRe, '').trim()
    if (!text) return []

    return stamps.map((ts) => ({ timestamp: ts, text }))
}

/**
 * Parse synced (timestamped) lyrics from a LyricsResult.
 * @returns {Array<{timestamp:number,text:string}>|null} null if no timestamps found
 */
function parseSyncedLyrics(lyrics) {
    if (!lyrics) return null

    const timed = []

    if (Array.isArray(lyrics.lines) && lyrics.lines.length) {
        for (const entry of lyrics.lines) {
            if (typeof entry === 'string') {
                timed.push(...parseLrcLine(entry))
            } else if (entry && Number.isFinite(Number(entry.timestamp))) {
                const text = String(entry.line ?? entry.text ?? '').trim()
                if (text)
                    timed.push({ timestamp: Number(entry.timestamp), text })
            }
        }
    }

    if (!timed.length && typeof lyrics === 'string') {
        for (const raw of lyrics.split(/\r?\n/))
            timed.push(...parseLrcLine(raw))
    }
    if (!timed.length && lyrics && typeof lyrics.text === 'string') {
        for (const raw of lyrics.text.split(/\r?\n/))
            timed.push(...parseLrcLine(raw))
    }

    if (!timed.length) return null

    timed.sort((a, b) => a.timestamp - b.timestamp)
    return timed
}

/**
 * Parse plain (unsynced) lyrics into an array of trimmed non-empty lines.
 */
function parsePlainLyrics(lyrics) {
    if (!lyrics) return []

    let lines = []

    if (typeof lyrics === 'string') {
        lines = lyrics.split(/\r?\n/)
    } else if (lyrics && typeof lyrics.text === 'string') {
        lines = lyrics.text.split(/\r?\n/)
    } else if (lyrics && Array.isArray(lyrics.lines)) {
        lines = lyrics.lines.map((line) =>
            typeof line === 'string' ? line : (line?.line ?? line?.text ?? '')
        )
    }

    return lines
        .map((line) => String(line).trim())
        .filter((line) => line.length > 0)
}

/**
 * Find the index of the active line for a given playback position (ms).
 */
function findActiveLine(timed, positionMs) {
    let active = -1
    for (let i = 0; i < timed.length; i++) {
        if (timed[i].timestamp <= positionMs) active = i
        else break
    }
    return active
}

// ────────────────────────────────────────────────────────────────────────────
// FORMATTING
// ────────────────────────────────────────────────────────────────────────────

function formatTime(ms) {
    const totalSeconds = Math.floor(ms / 1000)
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    return `${minutes}:${String(seconds).padStart(2, '0')}`
}

// Escape markdown special characters so user-provided lyrics don't break the
// embed formatting.
function escapeMd(s) {
    return String(s).replace(/[*_`~|\\<>]/g, '\\$&')
}

/**
 * Build a markdown block for the current synced-lyrics position.
 * Shows `context` lines above and below the active line; the active line
 * is bold (with a ♪ marker), surrounding lines use Discord's small-text `-#`.
 * @param {object} opts { context, heading }  — heading adds a `### ♪ Lyrics` prefix
 * @returns {string|null} markdown content, or null if no lyrics
 */
function formatLyricsBlock(
    timed,
    positionMs,
    { context = 1, heading = true } = {}
) {
    if (!timed || !timed.length) return null

    const active = findActiveLine(timed, positionMs)
    const parts = heading ? ['### ♪ Lyrics'] : []

    if (active < 0) {
        // song intro — show the first upcoming line with a "starting in" hint
        const secs = Math.max(
            0,
            Math.ceil((timed[0].timestamp - positionMs) / 1000)
        )
        parts.push(`-# starting in ${secs}s`)
        parts.push(`**♪ ${escapeMd(timed[0].text)}**`)
    } else {
        for (let i = active - context; i <= active + context; i++) {
            if (i < 0 || i >= timed.length) continue
            if (i === active) {
                parts.push(`**♪ ${escapeMd(timed[i].text)}**`)
            } else {
                parts.push(`-# ${escapeMd(timed[i].text)}`)
            }
        }
    }

    return parts.join('\n')
}

/**
 * Build a static markdown block from plain (unsynced) lyrics.
 */
function formatPlainLyricsBlock(lines, { maxLines = 6 } = {}) {
    if (!lines || !lines.length) return null

    const shown = lines.slice(0, maxLines)
    const more =
        lines.length > maxLines
            ? `\n-# … +${lines.length - maxLines} more lines`
            : ''

    return '### ♪ Lyrics\n' + shown.map(escapeMd).join('\n') + more
}

module.exports = {
    fetchLyrics,
    parseLrcLine,
    parseSyncedLyrics,
    parsePlainLyrics,
    findActiveLine,
    formatTime,
    escapeMd,
    formatLyricsBlock,
    formatPlainLyricsBlock,
}
