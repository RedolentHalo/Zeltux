const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    AttachmentBuilder,
    PermissionFlagsBits,
    MessageFlags,
} = require('discord.js')
const {
    buildContainer,
    replyError,
    replySuccess,
} = require('../../utils/embeds')
const WorldWar = require('../../models/WorldWar')
const Canvas = require('@napi-rs/canvas')
const { loadImg, loadLocal, encodeJPEG } = require('../../utils/canvasKit') // also registers the fonts

// Families registered by utils/canvasKit.js
const FONTS = {
    poppins: 'Poppins',
    poppinsMedium: 'Poppins-Medium',
    brunoAce: 'Bruno Ace',
}

// In-memory war state, keyed by warNumber: { guildId, message, running, stopped, timer }.
// The WorldWar model has no guild field, so this map is what scopes wars to a guild.
// Kept on globalThis so /reload of this file doesn't orphan a running game loop.
const wars = (globalThis.__zeltuxWorldWars ??= new Map())
const SETUP_TTL = 2 * 60 * 60 * 1000 // un-started wars expire after 2h

const COLORS = {
    red: '#ff4d4d',
    gold: '#ffc83d',
    silver: '#c4ccd8',
    bronze: '#d98b4a',
    ink: '#07090d',
    text: '#e6edf3',
    muted: '#8b949e',
    grey: '#6e7681',
}

// font() always falls back so a missing font file never breaks the render
const font = (size, family = FONTS.poppinsMedium) =>
    `${size}px "${family}", "${FONTS.poppins}", sans-serif`

// ---------------------------------------------------------------------------
// Drama kit
// ---------------------------------------------------------------------------
const ELIMINATION_MESSAGES = [
    'A mighty clash! {killer} emerges victorious over {victim}.',
    'The battlefield claims another as {killer} eliminates {victim}.',
    'With lightning speed, {killer} strikes down {victim}.',
    "{victim} falls to {killer}'s superior tactics.",
    'In an explosive confrontation, {killer} prevails over {victim}.',
    '{killer} unleashes a devastating attack, leaving {victim} in ruins.',
    'Like thunder from above, {killer} smites {victim}.',
    'In a whirlwind of steel, {killer} overwhelms {victim}.',
    '{killer} executes a perfect strike, spelling doom for {victim}.',
    "{victim} meets their end at {killer}'s masterful blade.",
    'With deadly precision, {killer} eliminates {victim}.',
    "{victim}'s last sight was {killer}'s unstoppable assault.",
    '{killer} channels the power of lightning to destroy {victim}.',
    'A dance of blades ends with {killer} standing over {victim}.',
    "{killer} burns through {victim}'s defenses like wildfire.",
    "{killer} crushes {victim}'s hopes of victory.",
    "{victim} learns too late of {killer}'s true power.",
    'Like an erupting volcano, {killer} obliterates {victim}.',
    "{killer} freezes {victim}'s dreams of victory.",
    '{killer} rains destruction upon {victim}.',
    '{killer} becomes a legend by defeating {victim}.',
    "{victim} couldn't escape {killer}'s relentless pursuit.",
    '{killer} performs a devastating combo on {victim}.',
    "{victim}'s story ends at {killer}'s hands.",
    "{killer} drowns {victim}'s hopes in a tide of power.",
]

const WEAPONS = ['⚔️', '🗡️', '🏹', '💥', '🔥', '⚡', '🌋', '❄️', '🌊', '🌪️']

// ---------------------------------------------------------------------------
// General helpers
// ---------------------------------------------------------------------------
function pickRandom(arr) {
    return arr[Math.floor(Math.random() * arr.length)]
}

function formatDuration(ms) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000))
    const minutes = Math.floor(totalSeconds / 60)
    const seconds = totalSeconds % 60
    if (minutes > 0) return `${minutes}m ${seconds}s`
    return `${seconds}s`
}

// Tiny seeded PRNG so decorative scatter (sparkles/confetti) is stable per render
function seededRandom(seed) {
    let a = seed >>> 0
    return () => {
        a = (a + 0x6d2b79f5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

// Bundled assets (decoded once by canvasKit); null when the file is missing
const loadAsset = (name) => loadLocal(name).catch(() => null)

function getDisplayName(guild, userId) {
    const member = guild.members.cache.get(userId)
    if (!member) return 'Warrior'
    return (
        member.displayName ||
        member.nickname ||
        member.user?.username ||
        'Warrior'
    )
}

// Canvas fonts can't draw emoji reliably, so strip them from names on images only
function getCanvasName(guild, userId) {
    const cleaned = getDisplayName(guild, userId)
        .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
        .replace(/\s+/g, ' ')
        .trim()
    return cleaned || 'Warrior'
}

// ---------------------------------------------------------------------------
// Avatars (canvasKit LRU cache, with a drawn fallback if the fetch fails)
// ---------------------------------------------------------------------------
function makePlaceholderAvatar(size, name) {
    const c = Canvas.createCanvas(size, size)
    const g = c.getContext('2d')
    const grad = g.createLinearGradient(0, 0, size, size)
    grad.addColorStop(0, '#30363d')
    grad.addColorStop(1, '#161b22')
    g.fillStyle = grad
    g.fillRect(0, 0, size, size)
    g.fillStyle = '#c9d1d9'
    g.font = font(Math.floor(size * 0.5), FONTS.brunoAce)
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(
        (name || '?').charAt(0).toUpperCase(),
        size / 2,
        size / 2 + size * 0.03
    )
    return c
}

async function fetchAvatarImage(guild, userId, size = 256) {
    const opts = { extension: 'png', size, forceStatic: true }
    const url =
        guild.members.cache.get(userId)?.displayAvatarURL?.(opts) ||
        guild.client?.users?.cache?.get(userId)?.displayAvatarURL?.(opts) ||
        `https://cdn.discordapp.com/embed/avatars/${Number(BigInt(userId || '0') % 6n)}.png`
    return (
        (await loadImg(url)) ||
        makePlaceholderAvatar(size, getCanvasName(guild, userId))
    )
}

// ---------------------------------------------------------------------------
// Canvas primitives
// ---------------------------------------------------------------------------
// Fills the path only; callers decide fill/stroke
function bevelPath(ctx, x, y, w, h, c) {
    ctx.beginPath()
    ctx.moveTo(x + c, y)
    ctx.lineTo(x + w, y)
    ctx.lineTo(x + w, y + h - c)
    ctx.lineTo(x + w - c, y + h)
    ctx.lineTo(x, y + h)
    ctx.lineTo(x, y + c)
    ctx.closePath()
}

function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, Math.min(Math.abs(w), Math.abs(h)) / 2)
    ctx.beginPath()
    ctx.moveTo(x + radius, y)
    ctx.lineTo(x + w - radius, y)
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
    ctx.lineTo(x + w, y + h - radius)
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
    ctx.lineTo(x + radius, y + h)
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
    ctx.lineTo(x, y + radius)
    ctx.quadraticCurveTo(x, y, x + radius, y)
    ctx.closePath()
}

// Shrinks the font until the text fits maxW. Leaves ctx.font set to the result.
function fitFont(
    ctx,
    text,
    maxW,
    size,
    family = FONTS.poppinsMedium,
    min = 14
) {
    let s = size
    ctx.font = font(s, family)
    while (ctx.measureText(text).width > maxW && s > min) {
        s -= 1
        ctx.font = font(s, family)
    }
    return s
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight, align = 'center') {
    const words = String(text).split(' ')
    const lines = []
    let current = ''
    for (const word of words) {
        const test = current ? `${current} ${word}` : word
        if (ctx.measureText(test).width > maxWidth && current) {
            lines.push(current)
            current = word
        } else {
            current = test
        }
    }
    if (current) lines.push(current)
    const startY = y - ((lines.length - 1) * lineHeight) / 2
    ctx.textAlign = align
    lines.forEach((line, i) => {
        ctx.fillText(line, x, startY + i * lineHeight)
    })
}

function drawCover(ctx, img, W, H) {
    const scale = Math.max(W / img.width, H / img.height)
    const dw = img.width * scale
    const dh = img.height * scale
    ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh)
}

function drawDarkGradientBackground(ctx, w, h, opts = {}) {
    const { top = '#0d1117', bottom = '#161b22' } = opts
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, top)
    grad.addColorStop(1, bottom)
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)
}

// Base gradient -> background art (dimmed, NOT hidden) -> tint -> scanlines.
// Static per size/tint, so it's composed once and blitted afterwards.
const backdropCache = new Map()
async function drawBackdrop(ctx, W, H, { tint, top, bottom } = {}) {
    const key = `${W}x${H}|${tint}|${top}|${bottom}`
    let layer = backdropCache.get(key)
    if (!layer) {
        layer = Canvas.createCanvas(W, H)
        const g = layer.getContext('2d')
        drawDarkGradientBackground(g, W, H, { top, bottom })
        const bg = await loadAsset('worldwar-background.png')
        if (bg) {
            drawCover(g, bg, W, H)
            g.fillStyle = 'rgba(8, 10, 15, 0.72)'
            g.fillRect(0, 0, W, H)
        }
        if (tint) {
            g.fillStyle = tint
            g.fillRect(0, 0, W, H)
        }
        g.fillStyle = 'rgba(255, 255, 255, 0.025)'
        for (let y = 0; y < H; y += 4) g.fillRect(0, y, W, 1)
        if (bg) backdropCache.set(key, layer) // don't cache a fallback render
    }
    ctx.drawImage(layer, 0, 0)
}

function drawVignette(ctx, W, H, color = '0, 0, 0', strength = 0.55) {
    const radial = ctx.createRadialGradient(
        W / 2,
        H / 2,
        H * 0.35,
        W / 2,
        H / 2,
        W * 0.75
    )
    radial.addColorStop(0, `rgba(${color}, 0)`)
    radial.addColorStop(1, `rgba(${color}, ${strength})`)
    ctx.fillStyle = radial
    ctx.fillRect(0, 0, W, H)
}

// Diagonal hazard stripes hugging the left/right edge
function drawSideStripes(ctx, W, H, color, side) {
    const stripW = 190
    const skew = H * 0.35
    ctx.save()
    if (side === 'right') {
        ctx.translate(W, 0)
        ctx.scale(-1, 1)
    }
    ctx.beginPath()
    ctx.rect(0, 0, stripW, H)
    ctx.clip()
    ctx.globalAlpha = 0.12
    ctx.fillStyle = color
    for (let i = -skew; i < stripW; i += 34) {
        ctx.beginPath()
        ctx.moveTo(i, 0)
        ctx.lineTo(i + 10, 0)
        ctx.lineTo(i + 10 + skew, H)
        ctx.lineTo(i + skew, H)
        ctx.closePath()
        ctx.fill()
    }
    ctx.restore()
}

function drawStar(ctx, x, y, s) {
    ctx.beginPath()
    ctx.moveTo(x, y - s * 3)
    ctx.lineTo(x + s, y - s)
    ctx.lineTo(x + s * 3, y)
    ctx.lineTo(x + s, y + s)
    ctx.lineTo(x, y + s * 3)
    ctx.lineTo(x - s, y + s)
    ctx.lineTo(x - s * 3, y)
    ctx.lineTo(x - s, y - s)
    ctx.closePath()
    ctx.fill()
}

function drawSparkles(ctx, W, H, count = 26, seed = 7) {
    const rnd = seededRandom(seed)
    ctx.save()
    ctx.fillStyle = COLORS.gold
    for (let i = 0; i < count; i++) {
        ctx.globalAlpha = 0.35 + rnd() * 0.5
        drawStar(ctx, rnd() * W, rnd() * H, 2 + rnd() * 3.5)
    }
    ctx.restore()
}

function drawConfetti(ctx, W, H, count = 70, seed = 21) {
    const rnd = seededRandom(seed)
    const palette = [COLORS.gold, COLORS.red, '#ffffff', '#58a6ff']
    ctx.save()
    for (let i = 0; i < count; i++) {
        ctx.save()
        ctx.translate(rnd() * W, rnd() * H * 0.78)
        ctx.rotate(rnd() * Math.PI)
        ctx.globalAlpha = 0.25 + rnd() * 0.4
        ctx.fillStyle = palette[Math.floor(rnd() * palette.length)]
        const w = 6 + rnd() * 8
        const h = 3 + rnd() * 4
        ctx.fillRect(-w / 2, -h / 2, w, h)
        ctx.restore()
    }
    ctx.restore()
}

function drawEmbers(ctx, W, H, count = 40, seed = 99) {
    const rnd = seededRandom(seed)
    ctx.save()
    for (let i = 0; i < count; i++) {
        const x = rnd() * W
        const y = H * 0.35 + rnd() * H * 0.65
        const r = 1 + rnd() * 2.5
        ctx.globalAlpha = 0.25 + rnd() * 0.55
        ctx.fillStyle = rnd() > 0.5 ? '#ff9f43' : COLORS.gold
        ctx.shadowColor = '#ff9f43'
        ctx.shadowBlur = 8
        ctx.beginPath()
        ctx.arc(x, y, r, 0, Math.PI * 2)
        ctx.fill()
    }
    ctx.restore()
}

function drawSunburst(ctx, cx, cy, radius, rays, color, alpha = 0.07) {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.fillStyle = color
    ctx.globalAlpha = alpha
    const step = (Math.PI * 2) / rays
    for (let i = 0; i < rays; i += 2) {
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.arc(0, 0, radius, i * step, (i + 1) * step)
        ctx.closePath()
        ctx.fill()
    }
    ctx.restore()
}

// ---------------------------------------------------------------------------
// Vector icons (emoji don't render reliably in canvas)
// ---------------------------------------------------------------------------
function drawIcon(ctx, type, cx, cy, size, color) {
    const s = size / 2
    ctx.save()
    ctx.translate(cx, cy)
    ctx.fillStyle = color
    ctx.strokeStyle = color
    ctx.lineWidth = Math.max(2, size / 9)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    switch (type) {
        case 'skull':
            ctx.beginPath()
            ctx.arc(0, -s * 0.15, s * 0.85, Math.PI * 0.9, Math.PI * 2.1)
            ctx.lineTo(s * 0.5, s * 0.75)
            ctx.lineTo(-s * 0.5, s * 0.75)
            ctx.closePath()
            ctx.fill()
            ctx.fillStyle = COLORS.ink
            ctx.beginPath()
            ctx.arc(-s * 0.35, -s * 0.1, s * 0.23, 0, Math.PI * 2)
            ctx.arc(s * 0.35, -s * 0.1, s * 0.23, 0, Math.PI * 2)
            ctx.fill()
            break
        case 'clock':
            ctx.beginPath()
            ctx.arc(0, 0, s * 0.9, 0, Math.PI * 2)
            ctx.stroke()
            ctx.beginPath()
            ctx.moveTo(0, -s * 0.5)
            ctx.lineTo(0, 0)
            ctx.lineTo(s * 0.4, s * 0.25)
            ctx.stroke()
            break
        case 'target':
            ctx.beginPath()
            ctx.arc(0, 0, s * 0.9, 0, Math.PI * 2)
            ctx.stroke()
            ctx.beginPath()
            ctx.arc(0, 0, s * 0.45, 0, Math.PI * 2)
            ctx.stroke()
            ctx.beginPath()
            ctx.arc(0, 0, s * 0.14, 0, Math.PI * 2)
            ctx.fill()
            break
        case 'shield':
            ctx.beginPath()
            ctx.moveTo(0, -s * 0.95)
            ctx.lineTo(s * 0.8, -s * 0.6)
            ctx.lineTo(s * 0.7, s * 0.2)
            ctx.quadraticCurveTo(s * 0.5, s * 0.7, 0, s * 0.95)
            ctx.quadraticCurveTo(-s * 0.5, s * 0.7, -s * 0.7, s * 0.2)
            ctx.lineTo(-s * 0.8, -s * 0.6)
            ctx.closePath()
            ctx.stroke()
            break
        default:
            break
    }
    ctx.restore()
}

function drawCrossedSwordsVector(ctx, cx, cy, size, color) {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.strokeStyle = color
    ctx.lineCap = 'round'
    for (const dir of [-1, 1]) {
        ctx.save()
        ctx.rotate((dir * Math.PI) / 4)
        ctx.lineWidth = size * 0.09
        ctx.beginPath()
        ctx.moveTo(0, size * 0.42)
        ctx.lineTo(0, -size * 0.5)
        ctx.stroke()
        ctx.lineWidth = size * 0.07
        ctx.beginPath()
        ctx.moveTo(-size * 0.16, size * 0.2)
        ctx.lineTo(size * 0.16, size * 0.2)
        ctx.stroke()
        ctx.lineWidth = size * 0.1
        ctx.beginPath()
        ctx.moveTo(0, size * 0.26)
        ctx.lineTo(0, size * 0.42)
        ctx.stroke()
        ctx.restore()
    }
    ctx.restore()
}

function drawCrownVector(ctx, cx, bottomY, w, h) {
    const x = cx - w / 2
    const y = bottomY - h
    ctx.save()
    ctx.shadowColor = 'rgba(255, 200, 61, 0.8)'
    ctx.shadowBlur = 30
    ctx.fillStyle = COLORS.gold
    ctx.beginPath()
    ctx.moveTo(x, bottomY)
    ctx.lineTo(x, y + h * 0.25)
    ctx.lineTo(x + w * 0.25, y + h * 0.55)
    ctx.lineTo(x + w * 0.5, y)
    ctx.lineTo(x + w * 0.75, y + h * 0.55)
    ctx.lineTo(x + w, y + h * 0.25)
    ctx.lineTo(x + w, bottomY)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
}

// ---------------------------------------------------------------------------
// HUD pieces
// ---------------------------------------------------------------------------
function drawHud(ctx, W, { left, center, right, accent, centerColor }) {
    const x = 40
    const y = 24
    const w = W - 80
    const h = 56
    const midY = y + h / 2 + 1
    ctx.save()
    bevelPath(ctx, x, y, w, h, 16)
    ctx.fillStyle = 'rgba(5, 7, 10, 0.72)'
    ctx.fill()
    ctx.globalAlpha = 0.6
    ctx.strokeStyle = accent
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.fillStyle = accent
    ctx.fillRect(x + 16, y + 14, 5, h - 28)

    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillStyle = accent
    ctx.font = font(22, FONTS.brunoAce)
    ctx.fillText(left, x + 34, midY)

    ctx.textAlign = 'center'
    ctx.fillStyle = centerColor || '#ffffff'
    ctx.font = font(22, FONTS.brunoAce)
    ctx.fillText(center, W / 2, midY)

    ctx.textAlign = 'right'
    ctx.fillStyle = COLORS.text
    ctx.font = font(20)
    const tw = ctx.measureText(right).width
    ctx.fillText(right, x + w - 24, midY)
    drawIcon(ctx, 'clock', x + w - 24 - tw - 20, y + h / 2, 20, COLORS.muted)
    ctx.restore()
}

function drawAvatarFrame(ctx, image, cx, cy, radius, color, dim = false) {
    // glow
    ctx.save()
    ctx.shadowColor = color
    ctx.shadowBlur = 45
    ctx.globalAlpha = 0.35
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(cx, cy, radius + 4, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()

    // outer thin ring
    ctx.save()
    ctx.globalAlpha = 0.35
    ctx.strokeStyle = color
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(cx, cy, radius + 16, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()

    // clipped avatar
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, radius, 0, Math.PI * 2)
    ctx.closePath()
    ctx.clip()
    ctx.drawImage(image, cx - radius, cy - radius, radius * 2, radius * 2)
    if (dim) {
        ctx.fillStyle = 'rgba(10, 13, 18, 0.6)'
        ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2)
    }
    ctx.restore()

    // main ring sits OUTSIDE the image so it never eats the avatar
    ctx.save()
    ctx.strokeStyle = color
    ctx.lineWidth = 6
    ctx.beginPath()
    ctx.arc(cx, cy, radius + 3, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
}

function drawKillSlash(ctx, cx, cy, r) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.clip()
    ctx.lineCap = 'round'
    const d = r * 0.72
    for (const [lw, col] of [
        [22, 'rgba(0, 0, 0, 0.45)'],
        [12, 'rgba(255, 77, 77, 0.9)'],
    ]) {
        ctx.strokeStyle = col
        ctx.lineWidth = lw
        ctx.beginPath()
        ctx.moveTo(cx - d, cy - d)
        ctx.lineTo(cx + d, cy + d)
        ctx.moveTo(cx + d, cy - d)
        ctx.lineTo(cx - d, cy + d)
        ctx.stroke()
    }
    ctx.restore()
}

function drawBadge(ctx, cx, cy, text, fill) {
    ctx.save()
    ctx.font = font(16)
    const w = ctx.measureText(text).width + 48
    const h = 32
    bevelPath(ctx, cx - w / 2, cy - h / 2, w, h, 9)
    ctx.fillStyle = fill
    ctx.fill()
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, cx, cy + 1)
    ctx.restore()
}

function drawEliminatedStamp(ctx, cx, cy) {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-0.2)
    const text = 'ELIMINATED'
    ctx.font = font(30, FONTS.brunoAce)
    const w = ctx.measureText(text).width + 44
    const h = 54
    ctx.fillStyle = 'rgba(10, 6, 8, 0.78)'
    roundRect(ctx, -w / 2, -h / 2, w, h, 8)
    ctx.fill()
    ctx.strokeStyle = COLORS.red
    ctx.lineWidth = 3
    ctx.stroke()
    ctx.lineWidth = 1
    roundRect(ctx, -w / 2 + 6, -h / 2 + 6, w - 12, h - 12, 5)
    ctx.stroke()
    ctx.fillStyle = COLORS.red
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 0, 2)
    ctx.restore()
}

// Segmented HP bar with an "HP" tag; width/centre match the column so everything lines up
function drawHpBar(ctx, cx, y, ratio, color) {
    const totalW = 300
    const h = 14
    const tagW = 34
    const barX = cx - totalW / 2 + tagW
    const barW = totalW - tagW
    const clamped = Math.max(0, Math.min(1, ratio))

    ctx.save()
    ctx.font = font(13)
    ctx.fillStyle = COLORS.muted
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText('HP', cx - totalW / 2, y + h / 2 + 1)

    roundRect(ctx, barX, y, barW, h, h / 2)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.09)'
    ctx.fill()

    if (clamped > 0) {
        ctx.save()
        roundRect(ctx, barX, y, barW, h, h / 2)
        ctx.clip()
        const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0)
        grad.addColorStop(0, color)
        grad.addColorStop(1, '#ffffff')
        ctx.fillStyle = grad
        ctx.globalAlpha = 0.92
        ctx.fillRect(barX, y, barW * clamped, h)
        ctx.restore()
    }

    // segment ticks
    ctx.save()
    roundRect(ctx, barX, y, barW, h, h / 2)
    ctx.clip()
    ctx.fillStyle = 'rgba(7, 9, 13, 0.7)'
    for (let i = 1; i < 10; i++)
        ctx.fillRect(barX + (barW / 10) * i - 1, y, 2, h)
    ctx.restore()
    ctx.restore()
}

function drawIconLabel(ctx, cx, y, icon, text, color, size = 18) {
    ctx.save()
    ctx.font = font(size)
    const tw = ctx.measureText(text).width
    const iconSize = size + 2
    const total = iconSize + 8 + tw
    const startX = cx - total / 2
    drawIcon(ctx, icon, startX + iconSize / 2, y, iconSize, color)
    ctx.fillStyle = color
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, startX + iconSize + 8, y + 1)
    ctx.restore()
}

function drawNamePlate(ctx, cx, y, name, color, size = 28, maxW = 330) {
    ctx.save()
    fitFont(ctx, name, maxW, size)
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(name, cx, y)
    ctx.restore()
}

function killTitle(count, firstBlood, isFinal) {
    if (isFinal) return 'FINAL BLOW'
    if (firstBlood) return 'FIRST BLOOD'
    if (count === 2) return 'DOUBLE KILL'
    if (count === 3) return 'TRIPLE KILL'
    if (count === 4) return 'QUAD KILL'
    if (count === 5) return 'RAMPAGE'
    if (count >= 6) return 'UNSTOPPABLE'
    return 'ELIMINATION'
}

// ---------------------------------------------------------------------------
// Duel renderer — used by BOTH the regular killcam and the final killcam
// ---------------------------------------------------------------------------
async function renderDuelCanvas({
    guild,
    killer,
    victim,
    kills,
    warStartTime,
    warNumber,
    remaining,
    message,
    mode = 'normal',
}) {
    const W = 1280
    const H = 720
    const isFinal = mode === 'final'
    const accent = isFinal ? COLORS.gold : COLORS.red
    const canvas = Canvas.createCanvas(W, H)
    const ctx = canvas.getContext('2d')

    await drawBackdrop(ctx, W, H, {
        tint: isFinal ? 'rgba(255, 200, 61, 0.08)' : 'rgba(255, 77, 77, 0.07)',
    })
    drawSideStripes(ctx, W, H, COLORS.red, 'left')
    drawSideStripes(ctx, W, H, '#7d8590', 'right')
    if (isFinal) drawEmbers(ctx, W, H)
    drawVignette(
        ctx,
        W,
        H,
        isFinal ? '120, 20, 20' : '0, 0, 0',
        isFinal ? 0.6 : 0.5
    )

    // ---- Layout constants (every column is derived from these) ----
    const killerCx = 300
    const victimCx = W - 300
    const cy = 340
    const r = 120
    const badgeY = cy - r - 32
    const nameY = cy + r + 40
    const hpY = nameY + 28
    const statY = hpY + 44

    // ---- HUD ----
    drawHud(ctx, W, {
        left: `WORLD WAR #${warNumber}`,
        center: isFinal ? 'FINAL KILLCAM' : `${remaining} ALIVE`,
        right: formatDuration(Date.now() - warStartTime),
        accent,
        centerColor: isFinal ? COLORS.gold : '#ffffff',
    })

    // ---- Avatars ----
    const [killerImg, victimImg] = await Promise.all([
        fetchAvatarImage(guild, killer, 256),
        fetchAvatarImage(guild, victim, 256),
    ])
    drawAvatarFrame(ctx, killerImg, killerCx, cy, r, accent, false)
    drawAvatarFrame(ctx, victimImg, victimCx, cy, r, COLORS.grey, true)
    drawKillSlash(ctx, victimCx, cy, r)
    drawEliminatedStamp(ctx, victimCx, cy)

    // ---- Badges (same y on both sides) ----
    drawBadge(
        ctx,
        killerCx,
        badgeY,
        isFinal ? 'CHAMPION-ELECT' : 'VICTOR',
        accent === COLORS.gold ? '#b8860b' : '#c0282d'
    )
    drawBadge(ctx, victimCx, badgeY, 'DOWN', '#3b424b')

    // ---- Name plates ----
    drawNamePlate(ctx, killerCx, nameY, getCanvasName(guild, killer), '#ffffff')
    drawNamePlate(ctx, victimCx, nameY, getCanvasName(guild, victim), '#9aa4ad')

    // ---- HP bars + stat line ----
    const killerHp = isFinal
        ? 0.15 + Math.random() * 0.3
        : 0.35 + Math.random() * 0.6
    drawHpBar(ctx, killerCx, hpY, killerHp, accent)
    drawHpBar(ctx, victimCx, hpY, 0, COLORS.grey)
    drawIconLabel(
        ctx,
        killerCx,
        statY,
        'skull',
        `KILLS  ${kills[killer] ?? 0}`,
        accent
    )
    drawIconLabel(ctx, victimCx, statY, 'skull', 'ELIMINATED', '#9aa4ad')

    // ---- Centre: crosshair, swords, kill title ----
    const midX = W / 2
    ctx.save()
    ctx.strokeStyle = accent
    ctx.globalAlpha = 0.9
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.arc(midX, cy, 62, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(midX, cy, 26, 0, Math.PI * 2)
    ctx.stroke()
    const arm = 78
    const gap = 36
    ctx.beginPath()
    ctx.moveTo(midX - arm, cy)
    ctx.lineTo(midX - gap, cy)
    ctx.moveTo(midX + gap, cy)
    ctx.lineTo(midX + arm, cy)
    ctx.moveTo(midX, cy - arm)
    ctx.lineTo(midX, cy - gap)
    ctx.moveTo(midX, cy + gap)
    ctx.lineTo(midX, cy + arm)
    ctx.stroke()
    ctx.restore()

    const sword = await loadAsset('sword.png')
    if (sword) {
        const sw = 100
        const sh = sword.width ? (sword.height / sword.width) * sw : sw
        ctx.drawImage(sword, midX - sw / 2, cy - sh / 2, sw, sh)
    } else {
        drawCrossedSwordsVector(ctx, midX, cy, 96, '#ffffff')
    }

    const totalKills = Object.values(kills).reduce((a, b) => a + b, 0)
    const title = killTitle(kills[killer] ?? 1, totalKills === 1, isFinal)
    ctx.save()
    fitFont(ctx, title, 380, 34, FONTS.brunoAce, 20)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.shadowColor = accent
    ctx.shadowBlur = 24
    ctx.fillStyle = COLORS.gold
    ctx.fillText(title, midX, cy + 122)
    ctx.restore()

    // ---- Narration banner ----
    const bannerX = 70
    const bannerW = W - 140
    const bannerH = 72
    const bannerY = H - bannerH - 40
    ctx.save()
    bevelPath(ctx, bannerX, bannerY, bannerW, bannerH, 18)
    ctx.fillStyle = 'rgba(5, 7, 10, 0.72)'
    ctx.fill()
    ctx.globalAlpha = 0.55
    ctx.strokeStyle = accent
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.globalAlpha = 1
    ctx.fillStyle = accent
    ctx.fillRect(bannerX + 18, bannerY + 16, 5, bannerH - 32)
    ctx.fillStyle = '#ffffff'
    ctx.font = font(22)
    ctx.textBaseline = 'middle'
    wrapText(ctx, message, W / 2 + 10, bannerY + bannerH / 2, bannerW - 120, 28)
    ctx.restore()

    return encodeJPEG(canvas, 90) // full-bleed photo backdrop: JPEG is ~5x smaller
}

// ---------------------------------------------------------------------------
// Podium
// ---------------------------------------------------------------------------
function drawPedestal(ctx, x, top, w, h, base, edge, label, labelSize) {
    ctx.save()
    const grad = ctx.createLinearGradient(0, top, 0, top + h)
    grad.addColorStop(0, base)
    grad.addColorStop(1, 'rgba(10, 12, 16, 0.92)')
    bevelPath(ctx, x, top, w, h, 14)
    ctx.fillStyle = grad
    ctx.fill()
    ctx.strokeStyle = edge
    ctx.lineWidth = 2
    ctx.stroke()
    // lit top edge
    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)'
    ctx.fillRect(x + 16, top + 1, w - 16, 5)
    // rank number
    ctx.fillStyle = edge
    ctx.font = font(labelSize, FONTS.brunoAce)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(label, x + w / 2, top + h / 2 + 6)
    ctx.restore()
}

// ---------------------------------------------------------------------------
// Command definition
// ---------------------------------------------------------------------------
module.exports = {
    data: new SlashCommandBuilder()
        .setName('worldwar')
        .setDescription('Manage the WorldWar game')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('setup')
                .setDescription('Setup the WorldWar game')
                .addIntegerOption((option) =>
                    option
                        .setName('min_participants')
                        .setDescription('Minimum participants')
                        .setRequired(true)
                        .setMinValue(2)
                        .setMaxValue(99)
                )
                .addIntegerOption(
                    (option) =>
                        option
                            .setName('max_participants')
                            .setDescription('Maximum participants')
                            .setRequired(true)
                            .setMinValue(3)
                            .setMaxValue(100) // members.fetch({ user }) and the start message cap out here
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('start')
                .setDescription('Start the WorldWar game.')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('cancel')
                .setDescription('Cancel the active WorldWar game.')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('stop')
                .setDescription('Stop the current WorldWar game early.')
        ),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return replyError(
                interaction,
                'WorldWar can only be played in a server.'
            )
        }
        if (
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyError(
                interaction,
                'You need the **Manage Server** permission to manage WorldWar.'
            )
        }
        const subcommand = interaction.options.getSubcommand()

        if (subcommand === 'setup') {
            await setupGame(interaction)
        } else if (subcommand === 'start') {
            await startGame(interaction)
        } else if (subcommand === 'cancel') {
            await endGame(interaction, 'canceled')
        } else if (subcommand === 'stop') {
            await endGame(interaction, 'completed')
        }
    },
}

// ---------------------------------------------------------------------------
// War state helpers (shared with interactions/worldWar.js)
// ---------------------------------------------------------------------------
const getWar = (warNumber) => wars.get(warNumber) ?? null

// The guild's active war document, or null. Scoped through the in-memory map.
async function findGuildWar(guildId) {
    const numbers = [...wars]
        .filter(([, w]) => w.guildId === guildId)
        .map(([n]) => n)
    if (!numbers.length) return null
    return WorldWar.findOne({ warNumber: { $in: numbers }, status: 'active' })
}

function forgetWar(warNumber) {
    const war = wars.get(warNumber)
    if (war?.timer) clearTimeout(war.timer)
    wars.delete(warNumber)
}

// Enlistment banner. `closed` replaces the status and disables the join button.
function buildSetupMessage(game, closed = null) {
    const { warNumber, minParticipants: min, maxParticipants: max } = game
    const count = game.participants.length
    const status = closed
        ? closed
        : count >= max
          ? 'Battlefield full — use `/worldwar start`'
          : count >= min
            ? 'Ready — use `/worldwar start`'
            : `${min - count} more needed`

    const { containers } = buildContainer({
        color: 'error',
        title: `🌎 World War #${warNumber}`,
        description:
            `> **The drums of war echo across the realm.**\n` +
            `> Last warrior standing wins — every elimination gets a killcam.\n` +
            `> Click below to deploy. There is no retreat once the war begins.`,
        fields: [
            {
                name: '🪖 Enlisted',
                value: `**${count} / ${max}**`,
                inline: true,
            },
            { name: '🎯 Minimum', value: `**${min}**`, inline: true },
            { name: '⏳ Status', value: status, inline: true },
        ],
    })
    containers[0].addActionRowComponents(
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId(`worldwar-join-${warNumber}`)
                .setLabel('⚔️  Deploy to the Battlefield')
                .setStyle(ButtonStyle.Danger)
                .setDisabled(Boolean(closed) || count >= max)
        )
    )
    return { components: containers, flags: MessageFlags.IsComponentsV2 }
}

// Freeze the enlistment banner (best effort — it may have been deleted).
async function closeSetupMessage(warNumber, game, label) {
    const message = wars.get(warNumber)?.message
    if (message)
        await message.edit(buildSetupMessage(game, label)).catch(() => {})
}

// ---------------------------------------------------------------------------
// Setup — dramatic dark enlistment banner with a Danger join button
// ---------------------------------------------------------------------------
async function setupGame(interaction) {
    const min = interaction.options.getInteger('min_participants')
    const max = interaction.options.getInteger('max_participants')

    if (max <= min)
        return replyError(
            interaction,
            'Maximum participants must be greater than the minimum.'
        )

    const existing = await findGuildWar(interaction.guildId)
    if (existing)
        return replyError(
            interaction,
            `World War **#${existing.warNumber}** is already open here — start or cancel it first.`
        )

    // Highest number + 1 (count + 1 collides once any document is removed).
    const last = await WorldWar.findOne({}, { warNumber: 1 })
        .sort({ warNumber: -1 })
        .lean()
    const warNumber = (last?.warNumber ?? 0) + 1

    let game
    try {
        game = await WorldWar.create({
            warNumber,
            minParticipants: min,
            maxParticipants: max,
            participants: [],
            status: 'active',
        })
    } catch (error) {
        console.error('Error saving game to database:', error)
        return replyError(
            interaction,
            'Failed to create the game. Please try again later.'
        )
    }

    const war = {
        guildId: interaction.guildId,
        message: null,
        running: false,
        stopped: null,
    }
    wars.set(warNumber, war)

    const response = await interaction.reply({
        ...buildSetupMessage(game),
        withResponse: true,
    })
    war.message = response?.resource?.message ?? null

    // Never-started wars expire instead of staying "active" forever.
    war.timer = setTimeout(async () => {
        if (war.running || wars.get(warNumber) !== war) return
        forgetWar(warNumber)
        const doc = await WorldWar.findOneAndUpdate(
            { warNumber, status: 'active' },
            { status: 'canceled', endedAt: Date.now() },
            { new: true }
        ).catch(() => null)
        if (doc && war.message)
            await war.message
                .edit(buildSetupMessage(doc, 'Expired — not started in time'))
                .catch(() => {})
    }, SETUP_TTL)
    war.timer.unref?.()
}

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
async function startGame(interaction) {
    const activeGame = await findGuildWar(interaction.guildId)
    if (!activeGame)
        return replyError(
            interaction,
            'No active WorldWar game found. Use `/worldwar setup` first.'
        )

    const war = wars.get(activeGame.warNumber)
    if (!war) return replyError(interaction, 'That war just ended.')
    if (war.running)
        return replyError(
            interaction,
            `World War **#${activeGame.warNumber}** is already running.`
        )

    if (activeGame.participants.length < activeGame.minParticipants) {
        return replyError(
            interaction,
            `Not enough participants — at least **${activeGame.minParticipants}** are required (**${activeGame.participants.length}** enlisted).`
        )
    }
    // Claimed synchronously (no await since the check) so a second /start can't run a second loop.
    war.running = true
    if (war.timer) clearTimeout(war.timer)

    try {
        const { containers, flags } = buildContainer({
            color: 'error',
            title: `🔥 World War #${activeGame.warNumber} — Battle Commencing`,
            description:
                `> **${activeGame.participants.length}** warriors enter. Only **1** will survive.\n` +
                `> ${activeGame.participants.map((id) => `<@${id}>`).join(', ')}`,
            footerText: 'Killcams broadcast every elimination.',
        })
        await interaction.reply({
            components: containers,
            flags,
            allowedMentions: { parse: [] },
        })
        await closeSetupMessage(
            activeGame.warNumber,
            activeGame,
            'War in progress'
        )

        const channel =
            interaction.channel ??
            (await interaction.client.channels.fetch(interaction.channelId))
        await runGame(channel, activeGame, interaction, war)
    } catch (error) {
        console.error(
            `[worldwar] game #${activeGame.warNumber} crashed:`,
            error
        )
        if (!war.stopped) {
            await WorldWar.updateOne(
                { _id: activeGame._id, status: 'active' },
                { status: 'canceled', endedAt: Date.now() }
            ).catch(() => {})
        }
    } finally {
        forgetWar(activeGame.warNumber)
    }
}

// ---------------------------------------------------------------------------
// Cancel / Stop (early) — both also halt a running game loop
// ---------------------------------------------------------------------------
async function endGame(interaction, status) {
    const activeGame = await findGuildWar(interaction.guildId)
    if (!activeGame)
        return replyError(
            interaction,
            `No active WorldWar game to ${status === 'canceled' ? 'cancel' : 'stop'}.`
        )

    const war = wars.get(activeGame.warNumber)
    if (!war) return replyError(interaction, 'That war just ended.')
    war.stopped = status
    activeGame.status = status
    activeGame.endedAt = Date.now()
    await activeGame.save()

    const label = status === 'canceled' ? 'Canceled' : 'Stopped early'
    // A running loop notices `stopped` after its current step and exits (finally → forgetWar).
    if (!war.running) {
        await closeSetupMessage(activeGame.warNumber, activeGame, label)
        forgetWar(activeGame.warNumber)
    }

    return replySuccess(
        interaction,
        `World War **#${activeGame.warNumber}** has been ${status === 'canceled' ? 'canceled' : 'stopped early'}.`,
        { ephemeral: false }
    )
}

// ---------------------------------------------------------------------------
// Main game loop — kills tracker, battle log, final killcam, war duration
// ---------------------------------------------------------------------------
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function runGame(channel, game, interaction, war) {
    let participants = [...game.participants]
    const kills = {}
    const joinTimes = {}
    const battleLog = [] // last 3 eliminations (newest last)
    const warStartTime = Date.now()

    // Make sure every participant is in the member cache so names/avatars resolve
    try {
        await interaction.guild.members.fetch({ user: participants })
    } catch (err) {
        console.error('WorldWar member prefetch failed:', err.message)
    }

    participants.forEach((id) => {
        kills[id] = 0
        joinTimes[id] = warStartTime
    })

    let lastElimination = null

    while (participants.length > 1) {
        if (war.stopped) return
        const killer = pickRandom(participants)
        const others = participants.filter((id) => id !== killer)
        const victim = pickRandom(others)

        kills[killer]++
        participants = participants.filter((id) => id !== victim)
        // Atomic push: never overwrites a concurrent cancel/stop status change.
        game.eliminated.push(victim)
        await WorldWar.updateOne(
            { _id: game._id },
            { $push: { eliminated: victim } }
        )

        lastElimination = {
            killer,
            victim,
            remaining: participants.length,
            killerKills: kills[killer],
        }

        battleLog.push({
            killer,
            victim,
            killerKills: kills[killer],
            remaining: participants.length,
            timestamp: Date.now(),
        })
        if (battleLog.length > 3) battleLog.shift()

        if (war.stopped) return
        await announceElimination({
            channel,
            killer,
            victim,
            remaining: participants.length,
            guild: interaction.guild,
            kills,
            battleLog,
            warStartTime,
            warNumber: game.warNumber,
        })

        if (participants.length > 1) await sleep(5000)
    }

    const winner = participants[0]
    const survivorTime = Date.now() - joinTimes[winner]
    const warDuration = Date.now() - warStartTime

    // Final killcam before the champion is crowned
    if (lastElimination && !war.stopped) {
        await announceFinalKillcam({
            channel,
            killer: lastElimination.killer,
            victim: lastElimination.victim,
            guild: interaction.guild,
            kills,
            warStartTime,
            warNumber: game.warNumber,
        })
        await sleep(4000)
    }
    if (war.stopped) return

    // Only crown a winner if nobody canceled/stopped the war meanwhile.
    const done = await WorldWar.updateOne(
        { _id: game._id, status: 'active' },
        { winner, status: 'completed', endedAt: Date.now() }
    )
    if (!done.modifiedCount) return

    // Runner-ups: last eliminated = 2nd, second-last eliminated = 3rd
    const eliminated = game.eliminated
    const runnerUps = []
    if (eliminated.length >= 1)
        runnerUps.push(eliminated[eliminated.length - 1])
    if (eliminated.length >= 2)
        runnerUps.push(eliminated[eliminated.length - 2])

    await displayWinner({
        channel,
        winner,
        runnerUps,
        warNumber: game.warNumber,
        guild: interaction.guild,
        kills,
        survivorTime,
        warDuration,
        totalParticipants: game.participants.length,
    })
}

// ---------------------------------------------------------------------------
// Elimination canvas + embed (battle log included)
// ---------------------------------------------------------------------------
async function announceElimination({
    channel,
    killer,
    victim,
    remaining,
    guild,
    kills,
    battleLog,
    warStartTime,
    warNumber,
}) {
    const killerName = getDisplayName(guild, killer)
    const victimName = getDisplayName(guild, victim)
    const template = pickRandom(ELIMINATION_MESSAGES)
    const weapon = pickRandom(WEAPONS)

    // Embed text keeps emoji + bold; the image uses a clean version (no emoji, no markdown)
    const rawMessage =
        `${weapon}  ` +
        template
            .replace(/\{killer\}/g, `**${killerName}**`)
            .replace(/\{victim\}/g, `**${victimName}**`)
    const canvasMessage = template
        .replace(/\{killer\}/g, getCanvasName(guild, killer))
        .replace(/\{victim\}/g, getCanvasName(guild, victim))

    const buffer = await renderDuelCanvas({
        guild,
        killer,
        victim,
        kills,
        warStartTime,
        warNumber,
        remaining,
        message: canvasMessage,
        mode: 'normal',
    })

    const attachment = new AttachmentBuilder(buffer, {
        name: 'elimination.jpg',
    })

    // Battle log lines (last 3 eliminations). Each line is prefixed so the
    // buildContainer blockquote renders all entries (the first line gets the
    // leading `>` automatically from buildContainer, subsequent lines keep
    // their own `>` prefix).
    const logLines = battleLog
        .map((entry, idx) => {
            const tag = idx === battleLog.length - 1 ? '🔴 NOW' : '○'
            const line = `${tag}  <@${entry.killer}>  →  ~~<@${entry.victim}>~~  (kills: ${entry.killerKills})`
            return idx === 0 ? line : `> ${line}`
        })
        .join('\n')

    const { containers, flags } = buildContainer({
        color: 'error',
        title: '☠️  Battlefield Report',
        description: `> ${rawMessage}`,
        imageUrl: 'attachment://elimination.jpg',
        thumbnailUrl:
            guild.members.cache.get(killer)?.displayAvatarURL({ size: 128 }) ||
            undefined,
        fields: [
            { name: '⚔️ Victor', value: `<@${killer}>`, inline: true },
            { name: '💀 Eliminated', value: `<@${victim}>`, inline: true },
            { name: '🎯 Remaining', value: `**${remaining}**`, inline: true },
            { name: '📜 Battle Log (last 3)', value: logLines || '—' },
        ],
    })

    await channel.send({ components: containers, files: [attachment], flags })
}

// ---------------------------------------------------------------------------
// Final killcam — the last elimination before the champion is crowned
// ---------------------------------------------------------------------------
async function announceFinalKillcam({
    channel,
    killer,
    victim,
    guild,
    kills,
    warStartTime,
    warNumber,
}) {
    const buffer = await renderDuelCanvas({
        guild,
        killer,
        victim,
        kills,
        warStartTime,
        warNumber,
        remaining: 1,
        message: `The final blow has been struck — ${getCanvasName(guild, killer)} ends the war.`,
        mode: 'final',
    })

    const attachment = new AttachmentBuilder(buffer, { name: 'killcam.jpg' })

    const { containers, flags } = buildContainer({
        color: 'error',
        title: '🎬  FINAL KILLCAM',
        description:
            `> The final elimination of WorldWar #${warNumber}.\n\n` +
            `### 💥 The Last Blow\n` +
            `> <@${killer}> struck down <@${victim}> — the last warrior before the champion is crowned.\n\n` +
            `> ☠️ **${kills[killer] ?? 0}** kills on <@${killer}>'s tally.`,
        imageUrl: 'attachment://killcam.jpg',
        thumbnailUrl:
            guild.members.cache.get(killer)?.displayAvatarURL({ size: 128 }) ||
            undefined,
        fields: [
            { name: '⚔️ Final Victor', value: `<@${killer}>`, inline: true },
            {
                name: '💀 Final Eliminated',
                value: `<@${victim}>`,
                inline: true,
            },
            {
                name: '🏆 Victor Kill Tally',
                value: `${kills[killer] ?? 0}`,
                inline: true,
            },
        ],
    })

    await channel.send({ components: containers, files: [attachment], flags })
}

// ---------------------------------------------------------------------------
// Winner canvas + embed (sunburst, podium, crown, stats HUD)
// ---------------------------------------------------------------------------
async function displayWinner({
    channel,
    winner,
    runnerUps,
    warNumber,
    guild,
    kills,
    survivorTime,
    warDuration,
    totalParticipants,
}) {
    const W = 1280
    const H = 950
    const canvas = Canvas.createCanvas(W, H)
    const ctx = canvas.getContext('2d')

    await drawBackdrop(ctx, W, H, {
        top: '#0d1117',
        bottom: '#0a0d12',
        tint: 'rgba(255, 200, 61, 0.04)',
    })

    // ---- Layout constants ----
    const cx = W / 2
    const baseY = 720 // podium floor
    const firstW = 300
    const sideW = 240
    const gap = 20
    const firstX = cx - firstW / 2
    const secondX = firstX - gap - sideW
    const thirdX = firstX + firstW + gap
    const firstH = 150
    const secondH = 110
    const thirdH = 80
    const firstTop = baseY - firstH
    const secondTop = baseY - secondH
    const thirdTop = baseY - thirdH

    // Avatar/name placement: name sits just above the pedestal, avatar just above the name
    const place = (top, nameSize, r) => ({
        nameY: top - 14 - nameSize / 2,
        cy: top - 28 - nameSize - r,
        r,
        nameSize,
    })
    const champ = place(firstTop, 40, 110)
    const second = place(secondTop, 22, 70)
    const third = place(thirdTop, 22, 70)

    // ---- Atmosphere ----
    const glow = ctx.createRadialGradient(
        cx,
        champ.cy,
        60,
        cx,
        champ.cy,
        W / 1.5
    )
    glow.addColorStop(0, 'rgba(255, 200, 61, 0.30)')
    glow.addColorStop(0.5, 'rgba(255, 200, 61, 0.08)')
    glow.addColorStop(1, 'rgba(255, 200, 61, 0)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, W, H)
    drawSunburst(ctx, cx, champ.cy, 1000, 28, COLORS.gold, 0.06)
    drawConfetti(ctx, W, H)
    drawSparkles(ctx, W, H)
    drawVignette(ctx, W, H, '0, 0, 0', 0.5)

    // ---- Title ----
    ctx.save()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = font(76, FONTS.brunoAce)
    ctx.shadowColor = 'rgba(255, 200, 61, 0.7)'
    ctx.shadowBlur = 28
    ctx.fillStyle = COLORS.gold
    ctx.fillText('CHAMPION', cx, 90)
    ctx.shadowBlur = 0
    const titleW = ctx.measureText('CHAMPION').width
    // flanking rules
    for (const dir of [-1, 1]) {
        const x1 = cx + dir * (titleW / 2 + 30)
        const x2 = cx + dir * (titleW / 2 + 30 + 200)
        const lg = ctx.createLinearGradient(x1, 0, x2, 0)
        lg.addColorStop(0, 'rgba(255, 200, 61, 0.9)')
        lg.addColorStop(1, 'rgba(255, 200, 61, 0)')
        ctx.strokeStyle = lg
        ctx.lineWidth = 3
        ctx.beginPath()
        ctx.moveTo(x1, 90)
        ctx.lineTo(x2, 90)
        ctx.stroke()
    }
    ctx.fillStyle = COLORS.text
    ctx.font = font(24)
    ctx.fillText(`OF WORLD WAR #${warNumber}`, cx, 146)
    ctx.restore()

    // ---- Podium floor line + pedestals ----
    ctx.save()
    const floor = ctx.createLinearGradient(120, 0, W - 120, 0)
    floor.addColorStop(0, 'rgba(255, 200, 61, 0)')
    floor.addColorStop(0.5, 'rgba(255, 200, 61, 0.7)')
    floor.addColorStop(1, 'rgba(255, 200, 61, 0)')
    ctx.strokeStyle = floor
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.moveTo(120, baseY + 1)
    ctx.lineTo(W - 120, baseY + 1)
    ctx.stroke()
    ctx.restore()

    drawPedestal(
        ctx,
        firstX,
        firstTop,
        firstW,
        firstH,
        'rgba(255, 200, 61, 0.55)',
        COLORS.gold,
        '1',
        60
    )
    if (runnerUps[0]) {
        drawPedestal(
            ctx,
            secondX,
            secondTop,
            sideW,
            secondH,
            'rgba(196, 204, 216, 0.45)',
            COLORS.silver,
            '2',
            46
        )
    }
    if (runnerUps[1]) {
        drawPedestal(
            ctx,
            thirdX,
            thirdTop,
            sideW,
            thirdH,
            'rgba(217, 139, 74, 0.5)',
            COLORS.bronze,
            '3',
            38
        )
    }

    // ---- Runner-ups ----
    const drawRunner = async (userId, slot, slotCx, color, nameColor) => {
        const img = await fetchAvatarImage(guild, userId, 128)
        drawAvatarFrame(ctx, img, slotCx, slot.cy, slot.r, color, false)
        drawNamePlate(
            ctx,
            slotCx,
            slot.nameY,
            getCanvasName(guild, userId),
            nameColor,
            slot.nameSize,
            sideW - 20
        )
    }
    if (runnerUps[0])
        await drawRunner(
            runnerUps[0],
            second,
            secondX + sideW / 2,
            COLORS.silver,
            COLORS.silver
        )
    if (runnerUps[1])
        await drawRunner(
            runnerUps[1],
            third,
            thirdX + sideW / 2,
            COLORS.bronze,
            COLORS.bronze
        )

    // ---- Champion ----
    const winnerImg = await fetchAvatarImage(guild, winner, 512)
    drawAvatarFrame(ctx, winnerImg, cx, champ.cy, champ.r, COLORS.gold, false)

    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.8)'
    ctx.shadowBlur = 12
    drawNamePlate(
        ctx,
        cx,
        champ.nameY,
        getCanvasName(guild, winner),
        '#ffffff',
        champ.nameSize,
        firstW + 80
    )
    ctx.restore()

    // Crown — asset if present, drawn fallback otherwise. Capped so it never hits the title.
    const crown = await loadAsset('crown.png')
    const crownBottom = champ.cy - champ.r + 26
    if (crown) {
        let cw = 170
        let ch = crown.width ? (crown.height / crown.width) * cw : cw
        if (ch > 130) {
            ch = 130
            cw = crown.height ? (crown.width / crown.height) * ch : cw
        }
        ctx.save()
        ctx.shadowColor = 'rgba(255, 200, 61, 0.8)'
        ctx.shadowBlur = 36
        ctx.drawImage(crown, cx - cw / 2, crownBottom - ch, cw, ch)
        ctx.restore()
    } else {
        drawCrownVector(ctx, cx, crownBottom, 150, 100)
    }

    // ---- Stats HUD panel ----
    const panelX = 100
    const panelW = W - 200
    const panelY = baseY + 40
    const panelH = 130
    ctx.save()
    bevelPath(ctx, panelX, panelY, panelW, panelH, 22)
    ctx.fillStyle = 'rgba(5, 7, 10, 0.72)'
    ctx.fill()
    ctx.globalAlpha = 0.6
    ctx.strokeStyle = COLORS.gold
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()

    const cells = [
        { icon: 'skull', label: 'KILLS', value: `${kills[winner] ?? 0}` },
        { icon: 'shield', label: 'WARRIORS', value: `${totalParticipants}` },
        {
            icon: 'clock',
            label: 'WAR TIME',
            value: formatDuration(warDuration),
        },
        { icon: 'target', label: 'RANK', value: '#1' },
    ]
    const cellW = panelW / cells.length
    cells.forEach((cell, i) => {
        const x = panelX + cellW * i + cellW / 2
        drawIcon(ctx, cell.icon, x, panelY + 32, 24, COLORS.gold)
        ctx.save()
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = COLORS.muted
        ctx.font = font(14)
        ctx.fillText(cell.label, x, panelY + 62)
        ctx.fillStyle = '#ffffff'
        fitFont(ctx, cell.value, cellW - 40, 32, FONTS.brunoAce, 18)
        ctx.fillText(cell.value, x, panelY + 94)
        ctx.restore()
        if (i < cells.length - 1) {
            ctx.save()
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
            ctx.lineWidth = 1
            ctx.beginPath()
            ctx.moveTo(panelX + cellW * (i + 1), panelY + 22)
            ctx.lineTo(panelX + cellW * (i + 1), panelY + panelH - 22)
            ctx.stroke()
            ctx.restore()
        }
    })

    const attachment = new AttachmentBuilder(await encodeJPEG(canvas, 90), {
        name: 'winner.jpg',
    })

    const { containers, flags } = buildContainer({
        color: 'warn',
        title: `🏆  World War Champion — #${warNumber}`,
        description:
            `> The dust settles... A lone warrior stands victorious!\n\n` +
            `### 👑 CHAMPION\n` +
            `> <@${winner}> has conquered WorldWar #${warNumber}, defeating **${
                totalParticipants - 1
            }** other warriors.`,
        imageUrl: 'attachment://winner.jpg',
        thumbnailUrl:
            guild.members.cache.get(winner)?.displayAvatarURL({ size: 128 }) ||
            undefined,
        fields: [
            {
                name: '☠️ Kills',
                value: `**${kills[winner] ?? 0}**`,
                inline: true,
            },
            {
                name: '⏱️ Survived',
                value: formatDuration(survivorTime),
                inline: true,
            },
            {
                name: '⏳ War Duration',
                value: formatDuration(warDuration),
                inline: true,
            },
            {
                name: '🥈 Runner-up',
                value: runnerUps[0] ? `<@${runnerUps[0]}>` : '—',
                inline: true,
            },
            {
                name: '🥉 Third',
                value: runnerUps[1] ? `<@${runnerUps[1]}>` : '—',
                inline: true,
            },
        ],
    })

    await channel.send({ components: containers, files: [attachment], flags })
}

module.exports.getWar = getWar
module.exports.buildSetupMessage = buildSetupMessage
module.exports.forgetWar = forgetWar
