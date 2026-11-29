// utils/pixelFont.js
// Minecraft-style bitmap font drawn rect-by-rect on an exact pixel grid.
// Always crisp, independent of any TTF. Non-ASCII characters fall back to a TTF.
//
// Usage:
//   const { plain, segsWidth, drawSegs, wrapLines } = require('../../utils/pixelFont')
//   drawSegs(ctx, plain('Hello', '#FFFFFF'), x, top, 3)   // 3 = logical px per font pixel

const FALLBACK_FAMILY = '"Minecraft", "PoppinsMedium", "Poppins", sans-serif'

const GLYPHS = {}
// rows: array of strings ('#' = pixel). y = first row (caps top = 0, baseline after row 6)
function def(ch, rows, y = 0) {
    const w = Math.max(...rows.map((r) => r.lastIndexOf('#') + 1))
    GLYPHS[ch] = { rows, w, y }
}

def('A', ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'])
def('B', ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'])
def('C', ['.###.', '#...#', '#....', '#....', '#....', '#...#', '.###.'])
def('D', ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'])
def('E', ['#####', '#....', '#....', '####.', '#....', '#....', '#####'])
def('F', ['#####', '#....', '#....', '####.', '#....', '#....', '#....'])
def('G', ['.###.', '#...#', '#....', '#.###', '#...#', '#...#', '.###.'])
def('H', ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'])
def('I', ['###', '.#.', '.#.', '.#.', '.#.', '.#.', '###'])
def('J', ['..###', '...#.', '...#.', '...#.', '...#.', '#..#.', '.##..'])
def('K', ['#...#', '#..#.', '#.#..', '##...', '#.#..', '#..#.', '#...#'])
def('L', ['#....', '#....', '#....', '#....', '#....', '#....', '#####'])
def('M', ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'])
def('N', ['#...#', '##..#', '#.#.#', '#.#.#', '#..##', '#...#', '#...#'])
def('O', ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'])
def('P', ['####.', '#...#', '#...#', '####.', '#....', '#....', '#....'])
def('Q', ['.###.', '#...#', '#...#', '#...#', '#.#.#', '#..#.', '.##.#'])
def('R', ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'])
def('S', ['.###.', '#...#', '#....', '.###.', '....#', '#...#', '.###.'])
def('T', ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'])
def('U', ['#...#', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'])
def('V', ['#...#', '#...#', '#...#', '#...#', '#...#', '.#.#.', '..#..'])
def('W', ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'])
def('X', ['#...#', '#...#', '.#.#.', '..#..', '.#.#.', '#...#', '#...#'])
def('Y', ['#...#', '#...#', '.#.#.', '..#..', '..#..', '..#..', '..#..'])
def('Z', ['#####', '....#', '...#.', '..#..', '.#...', '#....', '#####'])
// --- digits ---
def('0', ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'])
def('1', ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'])
def('2', ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'])
def('3', ['.###.', '#...#', '....#', '..##.', '....#', '#...#', '.###.'])
def('4', ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'])
def('5', ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'])
def('6', ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'])
def('7', ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'])
def('8', ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'])
def('9', ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'])
// --- lowercase, x-height (rows 2-6) ---
def('a', ['.###.', '....#', '.####', '#...#', '.####'], 2)
def('c', ['.###.', '#...#', '#....', '#...#', '.###.'], 2)
def('e', ['.###.', '#...#', '#####', '#....', '.###.'], 2)
def('m', ['##.#.', '#.#.#', '#.#.#', '#.#.#', '#.#.#'], 2)
def('n', ['####.', '#...#', '#...#', '#...#', '#...#'], 2)
def('o', ['.###.', '#...#', '#...#', '#...#', '.###.'], 2)
def('r', ['#.##.', '##..#', '#....', '#....', '#....'], 2)
def('s', ['.####', '#....', '.###.', '....#', '####.'], 2)
def('u', ['#...#', '#...#', '#...#', '#...#', '.####'], 2)
def('v', ['#...#', '#...#', '#...#', '.#.#.', '..#..'], 2)
def('w', ['#...#', '#...#', '#.#.#', '#.#.#', '.#.#.'], 2)
def('x', ['#...#', '.#.#.', '..#..', '.#.#.', '#...#'], 2)
def('z', ['#####', '...#.', '..#..', '.#...', '#####'], 2)
// --- lowercase with ascenders (rows 0-6) ---
def('b', ['#....', '#....', '####.', '#...#', '#...#', '#...#', '####.'])
def('d', ['....#', '....#', '.####', '#...#', '#...#', '#...#', '.####'])
def('f', ['..##.', '.#...', '###..', '.#...', '.#...', '.#...', '.#...'])
def('h', ['#....', '#....', '####.', '#...#', '#...#', '#...#', '#...#'])
def('i', ['#', '.', '#', '#', '#', '#', '#'])
def('k', ['#....', '#....', '#..#.', '#.#..', '##...', '#.#..', '#..#.'])
def('l', ['##.', '.#.', '.#.', '.#.', '.#.', '.#.', '.##'])
def('t', ['.#..', '.#..', '####', '.#..', '.#..', '.#..', '..##'])
// --- lowercase with descenders ---
def('g', ['.####', '#...#', '#...#', '#...#', '.####', '....#', '.###.'], 2)
def('p', ['####.', '#...#', '#...#', '#...#', '####.', '#....', '#....'], 2)
def('q', ['.####', '#...#', '#...#', '#...#', '.####', '....#', '....#'], 2)
def('y', ['#...#', '#...#', '#...#', '#...#', '.####', '....#', '.###.'], 2)
def('j', ['..#', '...', '..#', '..#', '..#', '..#', '..#', '#.#', '.#.'])
// --- punctuation ---
def('.', ['#'], 6)
def(',', ['#', '#'], 6)
def('!', ['#', '#', '#', '#', '#', '.', '#'])
def('?', ['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'])
def(':', ['#', '.', '.', '.', '#'], 2)
def(';', ['#', '.', '.', '.', '#', '#'], 2)
def('-', ['#####'], 3)
def('_', ['#####'], 8)
def('+', ['..#..', '..#..', '#####', '..#..', '..#..'], 2)
def('=', ['#####', '.....', '#####'], 3)
def('/', ['....#', '....#', '...#.', '..#..', '.#...', '#....', '#....'])
def('\\', ['#....', '#....', '.#...', '..#..', '...#.', '....#', '....#'])
def('|', ['#', '#', '#', '#', '#', '#', '#', '#', '#'])
def('(', ['..#', '.#.', '#..', '#..', '#..', '.#.', '..#'])
def(')', ['#..', '.#.', '..#', '..#', '..#', '.#.', '#..'])
def('[', ['###', '#..', '#..', '#..', '#..', '#..', '#..', '#..', '###'])
def(']', ['###', '..#', '..#', '..#', '..#', '..#', '..#', '..#', '###'])
def('{', ['..#', '.#.', '.#.', '#..', '.#.', '.#.', '..#'])
def('}', ['#..', '.#.', '.#.', '..#', '.#.', '.#.', '#..'])
def('<', ['...#.', '..#..', '.#...', '..#..', '...#.'], 1)
def('>', ['.#...', '..#..', '...#.', '..#..', '.#...'], 1)
def('*', ['#.#.#', '.###.', '#####', '.###.', '#.#.#'], 1)
def('#', ['.#.#.', '.#.#.', '#####', '.#.#.', '#####', '.#.#.', '.#.#.'])
def('%', ['##..#', '##..#', '...#.', '..#..', '.#...', '#..##', '#..##'])
def('&', ['.##..', '#..#.', '#.#..', '.#...', '#.#.#', '#..#.', '.##.#'])
def('@', ['.###.', '#...#', '#.###', '#.#.#', '#.###', '#....', '.####'])
def('$', ['..#..', '.####', '#.#..', '.###.', '..#.#', '####.', '..#..'])
def('^', ['..#..', '.#.#.', '#...#'])
def('~', ['.##.#', '#.##.'], 3)
def("'", ['#', '#'])
def('"', ['#.#', '#.#'])
def('`', ['#.', '.#'])

// A "segment" is { text, color, bold, italic, underline, strike }
const plain = (text, color = '#FFFFFF') => [
    {
        text,
        color,
        bold: false,
        italic: false,
        underline: false,
        strike: false,
    },
]

function shadowOf(hex) {
    const n = parseInt(hex.slice(1), 16)
    const r = Math.round(((n >> 16) & 255) * 0.25)
    const g = Math.round(((n >> 8) & 255) * 0.25)
    const b = Math.round((n & 255) * 0.25)
    return `rgb(${r}, ${g}, ${b})`
}

function glyphAdvance(ctx, ch, g, seg, u) {
    let a
    if (ch === ' ') a = 4 * u
    else if (g) a = (g.w + 1) * u
    else {
        ctx.font = `${u * 8}px ${FALLBACK_FAMILY}`
        a = Math.ceil(ctx.measureText(ch).width / u) * u
    }
    return a + (seg.bold ? u : 0)
}

function placeSegs(ctx, segs, x0, u) {
    let x = x0
    const placed = []
    for (const seg of segs) {
        const startX = x
        const items = []
        for (const ch of seg.text) {
            const g = GLYPHS[ch]
            items.push({ ch, g, x })
            x += glyphAdvance(ctx, ch, g, seg, u)
        }
        placed.push({ seg, items, startX, endX: x })
    }
    return { placed, end: x }
}

const segsWidth = (ctx, segs, u = 2) => placeSegs(ctx, segs, 0, u).end

function drawGlyph(ctx, g, x, top, seg, u = 2) {
    for (let r = 0; r < g.rows.length; r++) {
        const row = g.rows[r]
        const rowIdx = g.y + r
        const shift =
            seg && seg.italic
                ? Math.max(0, Math.floor((6 - rowIdx) / 3)) * u
                : 0
        for (let c = 0; c < row.length; c++) {
            if (row[c] === '#')
                ctx.fillRect(x + shift + c * u, top + rowIdx * u, u, u)
        }
    }
}

function drawPass(ctx, placed, top, dx, dy, shadow, u) {
    for (const { seg, items, startX, endX } of placed) {
        ctx.fillStyle = shadow ? shadowOf(seg.color) : seg.color
        for (const { ch, g, x } of items) {
            if (ch === ' ') continue
            const draw = (ox) => {
                if (g) drawGlyph(ctx, g, x + dx + ox, top + dy, seg, u)
                else {
                    ctx.font = `${u * 8}px ${FALLBACK_FAMILY}`
                    ctx.textBaseline = 'alphabetic'
                    ctx.textAlign = 'left'
                    ctx.fillText(ch, x + dx + ox, top + dy + 7 * u)
                }
            }
            draw(0)
            if (seg.bold) draw(u)
        }
        if (seg.underline)
            ctx.fillRect(startX + dx, top + dy + 8 * u, endX - startX, u)
        if (seg.strike)
            ctx.fillRect(startX + dx, top + dy + 3 * u, endX - startX, u)
    }
}

// Draws segments left-aligned, caps top at `top`. Shadows are drawn first, behind everything.
function drawSegs(ctx, segs, x, top, u = 2) {
    const { placed, end } = placeSegs(ctx, segs, x, u)
    drawPass(ctx, placed, top, u, u, true, u)
    drawPass(ctx, placed, top, 0, 0, false, u)
    return end
}

// Greedy word wrap into at most maxLines lines; the last line is truncated with "..."
function wrapLines(ctx, text, maxW, maxLines = 2, u = 2) {
    const w = (t) => segsWidth(ctx, plain(t), u)
    const fitChars = (t) => {
        while (t.length > 1 && w(t + '...') > maxW) t = t.slice(0, -1)
        return t + '...'
    }
    const words = String(text).split(/\s+/).filter(Boolean)
    const lines = []
    let cur = ''
    for (let word of words) {
        // hard-split words that can never fit on one line
        while (w(word) > maxW) {
            let cut = word.length - 1
            while (cut > 1 && w(word.slice(0, cut)) > maxW) cut--
            if (cur) {
                lines.push(cur)
                cur = ''
            }
            lines.push(word.slice(0, cut))
            word = word.slice(cut)
        }
        const test = cur ? `${cur} ${word}` : word
        if (w(test) > maxW && cur) {
            lines.push(cur)
            cur = word
        } else {
            cur = test
        }
    }
    if (cur) lines.push(cur)
    if (lines.length > maxLines) {
        const kept = lines.slice(0, maxLines)
        kept[maxLines - 1] = fitChars(
            kept[maxLines - 1] + ' ' + lines.slice(maxLines).join(' ')
        )
        return kept
    }
    return lines.length ? lines : ['']
}

module.exports = {
    GLYPHS,
    plain,
    shadowOf,
    segsWidth,
    drawSegs,
    drawGlyph,
    wrapLines,
}
