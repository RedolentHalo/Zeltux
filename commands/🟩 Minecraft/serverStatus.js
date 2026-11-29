const axios = require('axios')
const fs = require('fs')
const path = require('path')
const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js')
const net = require('net')
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas')
const { buildContainer, replyError } = require('../../utils/embeds')
const { encodePNG, loadImg } = require('../../utils/canvasKit')

// ---------------------------------------------------------------------------
// Fonts — absolute paths so it works no matter where the bot is launched from.
// Drop a Minecraft-style TTF at utils/Minecraft.ttf (optional) for the real look.
// It does not ship today: existsSync skips it and glyphs outside the built-in
// pixel font fall back to Poppins.
// ---------------------------------------------------------------------------
const UTILS = path.join(__dirname, '../../utils')
for (const [file, name] of [
    ['Poppins-Regular.ttf', 'Poppins'],
    ['Poppins-Medium.ttf', 'PoppinsMedium'],
    ['Minecraft.ttf', 'Minecraft'],
]) {
    try {
        const p = path.join(UTILS, file)
        if (fs.existsSync(p)) GlobalFonts.registerFromPath(p, name)
    } catch {}
}
const MOTD_FONT = '"Minecraft", "PoppinsMedium", "Poppins", sans-serif'

// ---------------------------------------------------------------------------
// MOTD parsing
// Segment shape: { text, color, bold, italic, underline, strike }
// ---------------------------------------------------------------------------
const DEFAULT_COLOR = '#AAAAAA' // server-list default MOTD colour (gray)

const MC_COLORS = {
    0: '#000000',
    1: '#0000AA',
    2: '#00AA00',
    3: '#00AAAA',
    4: '#AA0000',
    5: '#AA00AA',
    6: '#FFAA00',
    7: '#AAAAAA',
    8: '#555555',
    9: '#5555FF',
    a: '#55FF55',
    b: '#55FFFF',
    c: '#FF5555',
    d: '#FF55FF',
    e: '#FFFF55',
    f: '#FFFFFF',
}

const baseStyle = () => ({
    color: DEFAULT_COLOR,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
})

function toLines(value) {
    if (Array.isArray(value)) return value.map((l) => String(l ?? ''))
    if (typeof value === 'string') return value.split('\n')
    return []
}

// § codes: colours, §x§R§R§G§G§B§B hex colours, §l §o §n §m formats, §r reset
function parseLegacyLine(line) {
    const segs = []
    let style = baseStyle()
    let buf = ''
    const flush = () => {
        if (buf) {
            segs.push({ text: buf, ...style })
            buf = ''
        }
    }

    let i = 0
    while (i < line.length) {
        const ch = line[i]
        if (ch === '§' && i + 1 < line.length) {
            const hex = /^x(?:§[0-9a-f]){6}/i.exec(line.slice(i + 1))
            if (hex) {
                flush()
                style = {
                    ...baseStyle(),
                    color: '#' + hex[0].replace(/[x§]/gi, '').toUpperCase(),
                }
                i += 1 + hex[0].length
                continue
            }
            const code = line[i + 1].toLowerCase()
            if (MC_COLORS[code]) {
                flush()
                // a colour code resets formatting, like the real client
                style = { ...baseStyle(), color: MC_COLORS[code] }
            } else if (code === 'l') {
                flush()
                style = { ...style, bold: true }
            } else if (code === 'o') {
                flush()
                style = { ...style, italic: true }
            } else if (code === 'n') {
                flush()
                style = { ...style, underline: true }
            } else if (code === 'm') {
                flush()
                style = { ...style, strike: true }
            } else if (code === 'r') {
                flush()
                style = baseStyle()
            }
            // §k (obfuscated) and unknown codes are consumed and ignored
            i += 2
            continue
        }
        buf += ch
        i++
    }
    flush()
    return segs
}

function decodeEntities(str) {
    return str
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&apos;|&#0*39;/gi, "'")
        .replace(/&#x([0-9a-f]+);/gi, (_, h) =>
            String.fromCodePoint(parseInt(h, 16))
        )
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
        .replace(/&amp;/gi, '&')
}

function cssColor(css) {
    const m =
        /(?:^|[;\s])color\s*:\s*(#[0-9a-f]{6}|#[0-9a-f]{3}|rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\))/i.exec(
            css
        )
    if (!m) return null
    const v = m[1]
    if (v[0] === '#') {
        return v.length === 4
            ? '#' +
                  v
                      .slice(1)
                      .split('')
                      .map((c) => c + c)
                      .join('')
                      .toUpperCase()
            : v.toUpperCase()
    }
    const [r, g, b] = v.match(/\d+/g).map(Number)
    return (
        '#' +
        [r, g, b]
            .map((n) => n.toString(16).padStart(2, '0'))
            .join('')
            .toUpperCase()
    )
}

// Real tag-stack parser (handles nested spans, <b>/<strong>, entities, &nbsp;)
function parseHtmlLine(line) {
    const segs = []
    const stack = []
    const cur = () => (stack.length ? stack[stack.length - 1] : baseStyle())
    const VOID = new Set(['br', 'img', 'hr'])
    const re = /<\/?[a-z][^>]*>|[^<]+/gi
    let m
    while ((m = re.exec(line)) !== null) {
        const tok = m[0]
        if (tok[0] === '<') {
            if (tok[1] === '/') {
                stack.pop()
                continue
            }
            const name = /^<([a-z0-9]+)/i.exec(tok)[1].toLowerCase()
            if (VOID.has(name) || /\/>$/.test(tok)) continue
            const sm = /style\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(
                tok
            )
            const css = sm ? sm[1] || sm[2] || sm[3] || '' : ''
            const next = { ...cur() }
            if (
                name === 'b' ||
                name === 'strong' ||
                /font-weight\s*:\s*(bold|[6-9]00)/i.test(css)
            )
                next.bold = true
            if (
                name === 'i' ||
                name === 'em' ||
                /font-style\s*:\s*italic/i.test(css)
            )
                next.italic = true
            if (name === 'u' || /text-decoration[^;]*underline/i.test(css))
                next.underline = true
            if (
                name === 's' ||
                name === 'strike' ||
                /text-decoration[^;]*line-through/i.test(css)
            )
                next.strike = true
            const c = cssColor(css)
            if (c) next.color = c
            stack.push(next)
        } else {
            const text = decodeEntities(tok)
            if (text) segs.push({ text, ...cur() })
        }
    }
    return segs
}

// Prefer raw (§ codes carry the most info), then html, then clean
function getMotdSegments(motd) {
    if (!motd) return []
    let lines = []

    const raw = toLines(motd.raw)
    if (raw.some((l) => l.trim())) {
        lines = raw.map(parseLegacyLine)
    } else {
        const html = toLines(motd.html)
        if (html.some((l) => l.trim())) {
            lines = html.map(parseHtmlLine)
        } else {
            lines = toLines(motd.clean).map((l) => [
                { text: l, ...baseStyle() },
            ])
        }
    }

    // drop lines with nothing visible; the real client shows at most 2 lines
    return lines.filter((segs) => segs.some((s) => s.text.trim())).slice(0, 2)
}

// ---------------------------------------------------------------------------
// Built-in Minecraft-style pixel font.
// Drawn rect-by-rect on an exact pixel grid, so it is always crisp and never
// depends on whatever TTF is installed (TTFs were the cause of the uneven look).
// Characters outside this table fall back to the TTF.
// ---------------------------------------------------------------------------
const SCALE = 2 // canvas is rendered at 2x for sharpness
const U = 2 // logical px per font pixel (1 font pixel = 4 device px)
const FALLBACK_FONT = `${U * 8}px ${MOTD_FONT}`

const GLYPHS = {}
// rows: array of strings ('#' = pixel). y = first row (caps top = 0, baseline after row 6)
function def(ch, rows, y = 0) {
    const w = Math.max(...rows.map((r) => r.lastIndexOf('#') + 1))
    GLYPHS[ch] = { rows, w, y }
}

// --- capitals ---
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

function glyphAdvance(ctx, ch, g, seg) {
    let a
    if (ch === ' ') a = 4 * U
    else if (g) a = (g.w + 1) * U
    else {
        ctx.font = FALLBACK_FONT
        a = Math.ceil(ctx.measureText(ch).width / U) * U
    }
    return a + (seg.bold ? U : 0)
}

function placeSegs(ctx, segs, x0) {
    let x = x0
    const placed = []
    for (const seg of segs) {
        const startX = x
        const items = []
        for (const ch of seg.text) {
            const g = GLYPHS[ch]
            items.push({ ch, g, x })
            x += glyphAdvance(ctx, ch, g, seg)
        }
        placed.push({ seg, items, startX, endX: x })
    }
    return { placed, end: x }
}

const segsWidth = (ctx, segs) => placeSegs(ctx, segs, 0).end

function drawGlyph(ctx, g, x, top, seg, u = U) {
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

function drawPass(ctx, placed, top, dx, dy, shadow) {
    for (const { seg, items, startX, endX } of placed) {
        const color = shadow ? shadowOf(seg.color) : seg.color
        ctx.fillStyle = color
        for (const { ch, g, x } of items) {
            if (ch === ' ') continue
            const draw = (ox) => {
                if (g) drawGlyph(ctx, g, x + dx + ox, top + dy, seg)
                else {
                    ctx.font = FALLBACK_FONT
                    ctx.textBaseline = 'alphabetic'
                    ctx.textAlign = 'left'
                    ctx.fillText(ch, x + dx + ox, top + dy + 7 * U)
                }
            }
            draw(0)
            if (seg.bold) draw(U)
        }
        if (seg.underline)
            ctx.fillRect(startX + dx, top + dy + 8 * U, endX - startX, U)
        if (seg.strike)
            ctx.fillRect(startX + dx, top + dy + 3 * U, endX - startX, U)
    }
}

// Draws segments left-aligned with their top at `top`; shadows are drawn first, behind everything
function drawSegs(ctx, segs, x, top) {
    const { placed, end } = placeSegs(ctx, segs, x)
    drawPass(ctx, placed, top, U, U, true)
    drawPass(ctx, placed, top, 0, 0, false)
    return end
}

function shadowOf(hex) {
    const n = parseInt(hex.slice(1), 16)
    const r = Math.round(((n >> 16) & 255) * 0.25)
    const g = Math.round(((n >> 8) & 255) * 0.25)
    const b = Math.round((n & 255) * 0.25)
    return `rgb(${r}, ${g}, ${b})`
}

const plain = (text, color) => [
    {
        text,
        color,
        bold: false,
        italic: false,
        underline: false,
        strike: false,
    },
]

// ---------------------------------------------------------------------------
// Dirt background (the options_background tile). Put a real 16x16 texture at
// utils/dirt.png to use it; otherwise a matching dirt tile is generated.
// ---------------------------------------------------------------------------
function seededRandom(seed) {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6d2b79f5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function makeDirtTile() {
    const tile = createCanvas(16, 16)
    const t = tile.getContext('2d')
    const palette = [
        [134, 96, 67],
        [121, 85, 58],
        [110, 77, 52],
        [146, 107, 76],
        [96, 67, 45],
        [128, 90, 62],
        [105, 75, 50],
        [140, 100, 70],
    ]
    const rnd = seededRandom(1337)
    for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
            const [r, g, b] = palette[Math.floor(rnd() * palette.length)]
            t.fillStyle = `rgb(${r}, ${g}, ${b})`
            t.fillRect(x, y, 1, 1)
        }
    }
    return tile
}

let dirtTile = null
async function getDirtTile() {
    if (dirtTile) return dirtTile
    try {
        const p = path.join(UTILS, 'dirt.png')
        if (fs.existsSync(p)) dirtTile = await loadImage(p)
    } catch {}
    return (dirtTile ||= makeDirtTile())
}

function drawDirt(ctx, W, H, tile) {
    const T = 64 // 16 texels x 4 logical px, same proportions as the vanilla GUI at scale 2
    ctx.imageSmoothingEnabled = false
    for (let y = 0; y < H; y += T)
        for (let x = 0; x < W; x += T) ctx.drawImage(tile, x, y, T, T)
    // vanilla darkens the tile to ~25% brightness
    ctx.fillStyle = 'rgba(0, 0, 0, 0.68)'
    ctx.fillRect(0, 0, W, H)
    // soft edge shading like the server-list viewport
    for (const [y0, y1] of [
        [0, 8],
        [H, H - 8],
    ]) {
        const g = ctx.createLinearGradient(0, y0, 0, y1)
        g.addColorStop(0, 'rgba(0, 0, 0, 0.7)')
        g.addColorStop(1, 'rgba(0, 0, 0, 0)')
        ctx.fillStyle = g
        ctx.fillRect(0, Math.min(y0, y1), W, 8)
    }
}

// ---------------------------------------------------------------------------
// Ping bars
// ---------------------------------------------------------------------------
// Same tiers as the vanilla client: <150 / <300 / <600 / <1000 / else
function pingBars(ms) {
    if (ms == null) return { lit: 0, color: '#555555' }
    if (ms < 150) return { lit: 5, color: '#55FF55' }
    if (ms < 300) return { lit: 4, color: '#55FF55' }
    if (ms < 600) return { lit: 3, color: '#FFFF55' }
    if (ms < 1000) return { lit: 2, color: '#FFAA00' }
    return { lit: 1, color: '#FF5555' }
}

function drawPingBars(ctx, x, y, ms) {
    // x,y = top-left of a 20x16 box
    const { lit, color } = pingBars(ms)
    const barW = 3
    const gap = 1
    for (let i = 0; i < 5; i++) {
        const h = 4 + i * 3 // 4,7,10,13,16
        const bx = x + i * (barW + gap)
        const by = y + 16 - h
        if (i < lit) {
            ctx.fillStyle = shadowOf(color)
            ctx.fillRect(bx + 1, by + 1, barW, h)
            ctx.fillStyle = color
        } else {
            ctx.fillStyle = '#3a3a3a'
        }
        ctx.fillRect(bx, by, barW, h)
    }
}

function truncateToWidth(ctx, text, maxW) {
    const fits = (t) => segsWidth(ctx, plain(t, '#FFFFFF')) <= maxW
    if (fits(text)) return text
    let t = text
    while (t.length > 1 && !fits(t + '...')) t = t.slice(0, -1)
    return t + '...'
}

function drawDefaultIcon(ctx, x, y, size) {
    ctx.fillStyle = '#3b3b3b'
    ctx.fillRect(x, y, size, size)
    ctx.fillStyle = '#4a4a4a'
    ctx.fillRect(x + 4, y + 4, size - 8, size - 8)
    const g = GLYPHS['?']
    const u = 6
    const gx = x + Math.round((size - g.w * u) / 2)
    const gy = y + Math.round((size - 7 * u) / 2)
    ctx.fillStyle = '#222222'
    drawGlyph(ctx, g, gx + 3, gy + 3, null, u)
    ctx.fillStyle = '#aaaaaa'
    drawGlyph(ctx, g, gx, gy, null, u)
}

// ---------------------------------------------------------------------------
// Server-list row rendering (mimics the in-game multiplayer screen)
// ---------------------------------------------------------------------------
async function renderServerImage({ name, online, max, motdLines, icon, ping }) {
    const PAD = 8
    const ICON = 64
    const textX = PAD + ICON + 10
    const H = PAD * 2 + ICON
    const barsW = 20

    // --- measure to pick a canvas width ---
    const scratch = createCanvas(1, 1).getContext('2d')
    const motdW = motdLines.length
        ? Math.max(...motdLines.map((l) => segsWidth(scratch, l)))
        : 0
    const playerSegs = [
        ...plain(String(online), '#AAAAAA'),
        ...plain('/', '#555555'),
        ...plain(String(max), '#AAAAAA'),
    ]
    const playersW = segsWidth(scratch, playerSegs)
    const W = Math.min(900, Math.max(640, Math.ceil(textX + motdW + PAD + 6)))

    const canvas = createCanvas(W * SCALE, H * SCALE)
    const ctx = canvas.getContext('2d')
    ctx.scale(SCALE, SCALE)

    // --- dirt background ---
    drawDirt(ctx, W, H, await getDirtTile())

    // --- icon (pixel-crisp) ---
    const iconX = PAD
    const iconY = PAD
    ctx.imageSmoothingEnabled = false
    if (icon) ctx.drawImage(icon, iconX, iconY, ICON, ICON)
    else drawDefaultIcon(ctx, iconX, iconY, ICON)

    // vanilla text rows (top of capitals): name / motd1 / motd2
    const rowTop = (row) => iconY + [2, 24, 44][row]

    // --- ping bars + player count (right side) ---
    const barsX = W - PAD - barsW
    drawPingBars(ctx, barsX, iconY + 2, ping)
    const playersX = barsX - 10 - playersW
    drawSegs(ctx, playerSegs, playersX, rowTop(0))

    // --- server name ---
    const shownName = truncateToWidth(ctx, name, playersX - textX - 16)
    drawSegs(ctx, plain(shownName, '#FFFFFF'), textX, rowTop(0))

    // --- MOTD (clipped so a huge MOTD can never spill outside the row) ---
    ctx.save()
    ctx.beginPath()
    ctx.rect(textX, 0, W - textX - PAD, H)
    ctx.clip()
    motdLines
        .slice(0, 2)
        .forEach((segs, i) => drawSegs(ctx, segs, textX, rowTop(i + 1)))
    ctx.restore()

    return encodePNG(canvas) // async encode: keeps the event loop free
}

// ---------------------------------------------------------------------------
// Icon + ping helpers
// ---------------------------------------------------------------------------
async function getServerIcon(data, serverIp) {
    try {
        if (
            typeof data.icon === 'string' &&
            data.icon.startsWith('data:image')
        ) {
            return await loadImage(
                Buffer.from(data.icon.split(',')[1], 'base64')
            )
        }
    } catch {}
    // Cached (LRU) + 5 s timeout; resolves null on failure.
    return loadImg(`https://api.mcstatus.io/v2/icon/${serverIp}`)
}

// TCP connect time to the Java server (measured from the bot's host)
function tcpPing(host, port, timeout = 3000) {
    return new Promise((resolve) => {
        const start = process.hrtime.bigint()
        const sock = net.connect({ host, port: Number(port) || 25565 })
        const done = (v) => {
            sock.destroy()
            resolve(v)
        }
        sock.setTimeout(timeout)
        sock.once('connect', () =>
            done(Number((process.hrtime.bigint() - start) / 1000000n))
        )
        sock.once('timeout', () => done(null))
        sock.once('error', () => done(null))
    })
}

// ---------------------------------------------------------------------------
// Status lookup + message, shared with functions/serverStatusUpdater.js
// ---------------------------------------------------------------------------
// host or host:port, DNS/IP characters only, so nothing can be smuggled into the API path.
const VALID_HOST = /^[a-z0-9_.-]{1,253}(?::\d{1,5})?$/i
const isValidHost = (s) => VALID_HOST.test(String(s ?? ''))

// mcsrvstat v1 is deprecated; v3 requires a descriptive User-Agent.
async function fetchStatus(serverIp, gameMode) {
    if (!isValidHost(serverIp)) throw new Error('invalid server address')
    const base =
        gameMode === 'bedrock'
            ? 'https://api.mcsrvstat.us/bedrock/3/'
            : 'https://api.mcsrvstat.us/3/'
    const { data } = await axios.get(base + serverIp, {
        headers: { 'User-Agent': 'Zeltux-DiscordBot/1.0 (server status)' },
        timeout: 10_000,
    })
    return data
}

// Builds the full reply/edit payload ({ components, flags, files? }) for one server.
async function buildStatusPayload({
    data,
    serverIp,
    serverName,
    gameMode,
    extraFields = [],
    footerText,
}) {
    const title = serverName || serverIp
    if (!data?.online) {
        const { containers, flags } = buildContainer({
            color: 'error',
            title: `🔴 ${title}`,
            description: `**Offline** · \`${serverIp}\``,
            fields: extraFields,
            footerText,
        })
        return { components: containers, flags }
    }

    // Icon + ping in parallel (ping is TCP connect time to the API-resolved address, Java only)
    const [icon, ping] = await Promise.all([
        getServerIcon(data, serverIp),
        gameMode === 'java' && data.ip
            ? tcpPing(data.ip, data.port)
            : Promise.resolve(null),
    ])

    let files
    let imageUrl
    try {
        const buffer = await renderServerImage({
            name: title,
            online: data.players?.online ?? 0,
            max: data.players?.max ?? 0,
            motdLines: getMotdSegments(data.motd),
            icon,
            ping,
        })
        files = [new AttachmentBuilder(buffer, { name: 'status.png' })]
        imageUrl = 'attachment://status.png'
    } catch (err) {
        console.error('[serverStatus] image render failed:', err.message)
    }

    const fields = [
        {
            name: 'Address',
            value: `\`${data.ip || serverIp}:${data.port || '?'}\``,
            inline: true,
        },
        {
            name: 'Players',
            value: `**${data.players?.online ?? 0}** / ${data.players?.max ?? 0}`,
            inline: true,
        },
        {
            name: 'Version',
            value: `**${String(data.version || 'Unknown').slice(0, 60)}**`,
            inline: true,
        },
    ]
    if (data.hostname)
        fields.push({
            name: 'Hostname',
            value: `\`${data.hostname}\``,
            inline: true,
        })
    if (ping != null)
        fields.push({ name: 'Ping', value: `**${ping} ms**`, inline: true })
    fields.push(...extraFields)

    const { containers, flags } = buildContainer({
        color: 0x008080,
        title: `🟢 ${title}`,
        description: `**Online** · ${gameMode === 'bedrock' ? 'Bedrock' : 'Java'}`,
        imageUrl,
        fields,
        footerText,
    })
    const payload = { components: containers, flags }
    if (files) payload.files = files
    return payload
}

// ---------------------------------------------------------------------------
// Command
// ---------------------------------------------------------------------------
module.exports = {
    data: new SlashCommandBuilder()
        .setName('serverstatus')
        .setDescription('Get the status of a Minecraft server.')
        .addStringOption((option) =>
            option
                .setName('serverip')
                .setDescription('The IP address of the Minecraft server.')
                .setRequired(true)
                .setMaxLength(260)
        )
        .addStringOption((option) =>
            option
                .setName('gamemode')
                .setDescription(
                    'The game mode of the server (Java or Bedrock).'
                )
                .setRequired(true)
                .addChoices(
                    { name: 'Java', value: 'java' },
                    { name: 'Bedrock', value: 'bedrock' }
                )
        ),

    async execute(interaction) {
        const serverIp = interaction.options.getString('serverip').trim()
        const gameMode = interaction.options.getString('gamemode')

        if (!isValidHost(serverIp)) {
            return replyError(
                interaction,
                'Enter a server address like `play.example.net` or `1.2.3.4:25565`.'
            )
        }

        await interaction.deferReply()

        try {
            const data = await fetchStatus(serverIp, gameMode)
            await interaction.editReply(
                await buildStatusPayload({ data, serverIp, gameMode })
            )
        } catch (error) {
            console.error('[serverStatus]', serverIp, error.message)
            await replyError(
                interaction,
                `Could not fetch the status for \`${serverIp}\`. Please try again later.`
            ).catch(() => {})
        }
    },
}
// Exported for functions/serverStatusUpdater.js
module.exports.fetchStatus = fetchStatus
module.exports.buildStatusPayload = buildStatusPayload
module.exports.isValidHost = isValidHost
module.exports.renderServerImage = renderServerImage
module.exports.getMotdSegments = getMotdSegments
module.exports.getServerIcon = getServerIcon
module.exports.tcpPing = tcpPing
