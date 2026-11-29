// utils/autocomplete.js
// Guards every autocomplete response against the Discord API limits that
// trigger 50035 "Invalid Form Body":
//   - choice name   : 1–100 characters
//   - choice value  : 1–100 characters
//   - choices       : max 25 per respond()
//   - values        : must be unique within one respond()
//
// The original /play autocomplete returned raw `title - author` names and
// track URIs; long Spotify/YouTube titles overflowed the 100-char name
// limit and crashed with
// `data.choices[N].name[BASE_TYPE_BAD_LENGTH]: Must be between 1 and 100`.

const MAX_NAME = 100
const MAX_VALUE = 100
const MAX_CHOICES = 25

/** Cut a string to `max` characters, appending an ellipsis when truncated. */
function truncate(text, max = MAX_NAME) {
    const str = String(text ?? '')
    if (str.length <= max) return str
    return str.slice(0, Math.max(0, max - 1)) + '…'
}

/**
 * Build autocomplete choices from lavalink search results.
 * Guarantees the limits above. If a track URI is longer than 100 chars
 * (not valid as a choice value), the track title is submitted as the value
 * instead — execute() then re-searches by text and plays the first hit.
 *
 * @param {Array<{info?: {title?: string, author?: string, uri?: string}}>} tracks
 * @param {number} [max=25]
 * @returns {Array<{name: string, value: string}>}
 */
function trackChoices(tracks, max = MAX_CHOICES) {
    const out = []
    const seenValues = new Set()

    for (const track of Array.isArray(tracks) ? tracks : []) {
        if (out.length >= max) break
        const info = track?.info ?? track ?? {}
        const title = info.title ?? 'Unknown title'
        const author = info.author ?? 'Unknown artist'
        const label = `${title} — ${author}`

        let value = String(info.uri ?? label)
        if (value.length > MAX_VALUE) {
            // The URI cannot legally be a choice value — submit the title as
            // the query instead.
            value = String(title)
        }
        value = value.slice(0, MAX_VALUE)

        if (!value || seenValues.has(value)) continue
        seenValues.add(value)

        out.push({ name: truncate(label), value })
    }
    return out
}

/**
 * Choice for a search result that IS a playlist (single-row response).
 * @param {{title?: string}} playlist
 * @param {number} trackCount
 * @param {string} fallbackValue - the raw typed query (used as the value)
 */
function playlistChoice(playlist, trackCount, fallbackValue) {
    const title = playlist?.title ?? 'Unknown'
    return [
        {
            name: truncate(`📑 Playlist: ${title} (${trackCount} tracks)`),
            value: String(fallbackValue).slice(0, MAX_VALUE) || 'playlist',
        },
    ]
}

/**
 * Choice for a stored user playlist (name + track count).
 * The value is the playlist name, so it must stay within 100 chars; names
 * longer than that are truncated by `playlistNameValue` and the lookup
 * falls back to a prefix match.
 */
function storedPlaylistChoice(playlist) {
    const name = playlist?.name ?? ''
    const count = Array.isArray(playlist?.tracks) ? playlist.tracks.length : 0
    return {
        name: truncate(`${name} (${count} tracks)`),
        value: String(name).slice(0, MAX_VALUE),
    }
}

/**
 * Sanitize a list of {name, value} choices for ANY command autocomplete
 * (ticket categories, button-role panels, playlists, ...): enforces the
 * 100-char limits, drops empty/duplicate values and caps at 25 choices.
 * Values default to the name when missing.
 */
function safeChoices(choices) {
    const out = []
    const seenValues = new Set()
    for (const choice of Array.isArray(choices) ? choices : []) {
        if (out.length >= MAX_CHOICES) break
        const name = String(choice?.name ?? '').trim()
        let value = String(choice?.value ?? choice?.name ?? '').trim()
        if (!name || !value) continue
        if (value.length > MAX_VALUE) value = value.slice(0, MAX_VALUE)
        if (seenValues.has(value)) continue
        seenValues.add(value)
        out.push({ name: truncate(name), value })
    }
    return out
}

/** Safe respond(): never throws, always sends a valid (possibly empty) body. */
async function respondSafe(interaction, choices) {
    // safeChoices also drops duplicate values, which Discord rejects with 50035
    // (the old filter let them through and the whole respond() failed).
    const safe = safeChoices(choices)
    try {
        await interaction.respond(safe)
        return true
    } catch (error) {
        // Token expired (user kept typing past the 3s window) or duplicate
        // respond — nothing useful to do, so fail quietly.
        console.error('[autocomplete] respond failed:', error?.message ?? error)
        return false
    }
}

module.exports = {
    MAX_NAME,
    MAX_VALUE,
    MAX_CHOICES,
    truncate,
    trackChoices,
    playlistChoice,
    storedPlaylistChoice,
    safeChoices,
    respondSafe,
}
