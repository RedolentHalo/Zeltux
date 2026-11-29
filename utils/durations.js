// utils/durations.js
// Parse "5m / 3d / 1d12h / perm" into milliseconds, and format back to compact / long strings.
// Units: s, m, h, d, w. Bare number = minutes (matches OnWEED behaviour).

const UNIT_MS = {
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
    w: 604_800_000,
}
const PERMANENT_WORDS = new Set([
    'perm',
    'permanent',
    'permanentely',
    'forever',
])
// Upper bound so absurd input ("99999999w") can't produce Infinity / invalid Dates.
const MAX_DURATION_MS = 10 * 365 * UNIT_MS.d
const invalid = (input) =>
    new Error(
        `Invalid duration "${input}". Valid examples: 30s, 5m, 2h, 3d, 1d12h, perm.`
    )

/**
 * @param {string} input
 * @returns {number|null} milliseconds, or null for permanent
 * @throws {Error} when the input cannot be parsed
 */
function parseDuration(input) {
    const raw = String(input ?? '')
        .trim()
        .toLowerCase()
    if (!raw || PERMANENT_WORDS.has(raw)) return null
    const validFormat = /^(?:\d+\s*(?:w|d|h|m|s)\s*)+$/i
    if (!/^\d+$/.test(raw) && !validFormat.test(raw)) throw invalid(input)

    const re = /(\d+)\s*(w|d|h|m|s)/gi
    // "0" used to return 0, which callers treat as falsy = PERMANENT.
    let total = /^\d+$/.test(raw) ? Number(raw) * UNIT_MS.m : 0
    let matched = total > 0
    let m
    while ((m = re.exec(raw)) !== null) {
        matched = true
        total += Number(m[1]) * UNIT_MS[m[2]]
    }
    if (!matched || !Number.isFinite(total) || total <= 0) throw invalid(input)
    if (total > MAX_DURATION_MS)
        throw new Error(`Duration "${input}" is too long (max 10 years).`)
    return total
}

function formatDuration(ms) {
    if (!ms || ms <= 0) return 'Permanent'
    const units = [
        ['w', 'week', UNIT_MS.w],
        ['d', 'day', UNIT_MS.d],
        ['h', 'hour', UNIT_MS.h],
        ['m', 'minute', UNIT_MS.m],
        ['s', 'second', UNIT_MS.s],
    ]
    const parts = []
    let rest = ms
    for (const [, label, size] of units) {
        const value = Math.floor(rest / size)
        if (value > 0) {
            parts.push(`${value} ${label}${value > 1 ? 's' : ''}`)
            rest -= value * size
        }
    }
    return parts.join(' ') || '0 seconds'
}

function formatDurationCompact(ms) {
    if (!ms || ms <= 0) return null
    const units = [
        ['w', UNIT_MS.w],
        ['d', UNIT_MS.d],
        ['h', UNIT_MS.h],
        ['m', UNIT_MS.m],
        ['s', UNIT_MS.s],
    ]
    const parts = []
    let rest = ms
    for (const [label, size] of units) {
        const value = Math.floor(rest / size)
        if (value > 0) {
            parts.push(`${value}${label}`)
            rest -= value * size
        }
    }
    return parts.join('') || '0s'
}

module.exports = {
    parseDuration,
    formatDuration,
    formatDurationCompact,
    UNIT_MS,
    MAX_DURATION_MS,
}
