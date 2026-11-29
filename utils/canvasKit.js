// Save as: utils/canvasKit.js
// Shared canvas helpers for every image generator (level, leaderboard, welcome,
// WorldWar, music cards, botinfo, Minecraft). Fonts register once, here.

const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas')
const sharp = require('sharp')
const fetch = require('node-fetch')
const path = require('path')

// ─────────────────────────────────────────────
// FONTS (this file lives in /utils next to the .ttf files)
// ─────────────────────────────────────────────

GlobalFonts.registerFromPath(
    path.join(__dirname, 'Poppins-Regular.ttf'),
    'Poppins'
)
GlobalFonts.registerFromPath(
    path.join(__dirname, 'Poppins-Medium.ttf'),
    'Poppins-Medium'
)
GlobalFonts.registerFromPath(
    path.join(__dirname, 'BrunoAce-Regular.ttf'),
    'Bruno Ace'
)

const F_REGULAR = '"Poppins", "Segoe UI", Arial, sans-serif'
const F_MEDIUM = '"Poppins-Medium", "Poppins", "Segoe UI", Arial, sans-serif'
const F_NUMBER = '"Bruno Ace", "Poppins-Medium", "Segoe UI", Arial, sans-serif'

// Render at 2x so images stay crisp when Discord scales them
const SCALE = 2
const BLURPLE = '#5865F2'

// ─────────────────────────────────────────────
// COLOUR HELPERS
// ─────────────────────────────────────────────

function hexToRgb(hex) {
    const clean = String(hex).replace('#', '')
    const full =
        clean.length === 3
            ? clean
                  .split('')
                  .map((c) => c + c)
                  .join('')
            : clean
    const n = parseInt(full, 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function toHex(r, g, b) {
    return (
        '#' +
        [r, g, b]
            .map((v) =>
                Math.max(0, Math.min(255, Math.round(v)))
                    .toString(16)
                    .padStart(2, '0')
            )
            .join('')
    )
}

function hexToRgba(hex, alpha) {
    const [r, g, b] = hexToRgb(hex)
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

// Blend colour `a` towards colour `b` by t (0–1); returns a hex string
function mix(a, b, t) {
    const A = hexToRgb(a)
    const B = hexToRgb(b)
    return toHex(
        A[0] + (B[0] - A[0]) * t,
        A[1] + (B[1] - A[1]) * t,
        A[2] + (B[2] - A[2]) * t
    )
}

const mixHex = (hex, t) => mix(hex, '#ffffff', t) // lighten

// ─────────────────────────────────────────────
// SHAPE / TEXT HELPERS
// ─────────────────────────────────────────────

// Rounded-rect path only (no clip) so shadows and glows still render
function rr(ctx, x, y, w, h, r) {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    return ctx
}

function fitText(ctx, text, maxWidth) {
    text = String(text ?? '')
    if (ctx.measureText(text).width <= maxWidth) return text
    let out = text
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
        out = out.slice(0, -1)
    }
    return out.trimEnd() + '…'
}

// Shrinks the font first, then ellipsizes. Leaves ctx.font set to the result.
function fitFont(ctx, text, maxWidth, size, minSize, family) {
    let s = size
    ctx.font = `${s}px ${family}`
    while (ctx.measureText(String(text)).width > maxWidth && s > minSize) {
        s -= 1
        ctx.font = `${s}px ${family}`
    }
    return fitText(ctx, text, maxWidth)
}

function text(ctx, str, x, y, size, color, family = F_REGULAR, align = 'left') {
    ctx.font = `${size}px ${family}`
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(str, x, y)
    ctx.textAlign = 'left'
}

// ─────────────────────────────────────────────
// IMAGES
// ─────────────────────────────────────────────

// Downloaded images are cached by URL (LRU). Discord avatar/artwork URLs embed a
// content hash, so a changed avatar is simply a new key. Failures are not cached.
const IMG_CACHE_MAX = 400
const imgCache = new Map() // url -> Promise<Image|null>

async function fetchImg(url, timeout) {
    try {
        const res = await fetch(url, { timeout })
        if (!res.ok) return null
        const buf = await res.buffer()
        try {
            return await loadImage(buf) // skia decodes png/jpeg/webp/gif natively
        } catch {
            return await loadImage(await sharp(buf).png().toBuffer()) // exotic formats
        }
    } catch {
        return null
    }
}

// Downloads any image (webp/jpg/png) and returns it, or null on failure
async function loadImg(url, timeout = 5000) {
    if (!url) return null
    const key = String(url)
    const hit = imgCache.get(key)
    if (hit) {
        imgCache.delete(key) // refresh LRU position
        imgCache.set(key, hit)
        return hit
    }
    const pending = fetchImg(key, timeout).then((img) => {
        if (!img) imgCache.delete(key)
        return img
    })
    imgCache.set(key, pending)
    if (imgCache.size > IMG_CACHE_MAX)
        imgCache.delete(imgCache.keys().next().value)
    return pending
}

// Bundled images in /utils (backgrounds, icons) are decoded once and reused.
const localCache = new Map()
function loadLocal(file) {
    if (!localCache.has(file)) {
        const p = loadImage(path.join(__dirname, file)).catch((err) => {
            localCache.delete(file)
            throw err
        })
        localCache.set(file, p)
    }
    return localCache.get(file)
}

// A bundled image pre-scaled to w×h (cached), so drawing it is a plain blit.
const scaledCache = new Map()
async function loadLocalScaled(file, w, h) {
    const key = `${file}@${w}x${h}`
    if (!scaledCache.has(key)) {
        const img = await loadLocal(file)
        const c = createCanvas(w, h)
        c.getContext('2d').drawImage(img, 0, 0, w, h)
        scaledCache.set(key, c)
    }
    return scaledCache.get(key)
}

// Encode off the event loop (canvas.toBuffer() blocks the whole bot while it runs).
const encodePNG = (canvas) => canvas.encode('png')
const encodeJPEG = (canvas, quality = 90) => canvas.encode('jpeg', quality)

// Picks a vivid, readable accent colour from an image (falls back to blurple)
function getAccent(img, fallback = BLURPLE) {
    if (!img) return fallback
    try {
        const c = createCanvas(16, 16)
        const x = c.getContext('2d')
        x.drawImage(img, 0, 0, 16, 16)
        const d = x.getImageData(0, 0, 16, 16).data

        let r = 0
        let g = 0
        let b = 0
        let w = 0
        for (let i = 0; i < d.length; i += 4) {
            const R = d[i]
            const G = d[i + 1]
            const B = d[i + 2]
            const max = Math.max(R, G, B)
            const min = Math.min(R, G, B)
            const sat = max ? (max - min) / max : 0
            const wt = sat * sat * (max / 255) + 0.01 // favour vivid pixels
            r += R * wt
            g += G * wt
            b += B * wt
            w += wt
        }

        let hex = toHex(r / w, g / w, b / w)
        const [R, G, B] = hexToRgb(hex)
        const lum = 0.299 * R + 0.587 * G + 0.114 * B
        if (lum < 120)
            hex = mixHex(hex, (120 - lum) / (255 - lum)) // too dark
        else if (lum > 205) hex = mix(hex, '#000000', 0.2) // too bright
        return hex
    } catch {
        return fallback
    }
}

// Cheap "blur": shrink the image, then scale it back up with smoothing
function drawBlurred(ctx, img, W, H) {
    const s1 = createCanvas(24, 24)
    s1.getContext('2d').drawImage(img, 0, 0, 24, 24)

    const s2 = createCanvas(120, 120)
    const c2 = s2.getContext('2d')
    c2.imageSmoothingEnabled = true
    c2.imageSmoothingQuality = 'high'
    c2.drawImage(s1, 0, 0, 120, 120)

    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(s2, 0, 0, W, H)
}

// Draws an image "cover"-fitted inside a rounded rect
function cover(ctx, img, x, y, w, h, r) {
    ctx.save()
    rr(ctx, x, y, w, h, r)
    ctx.clip()
    const scale = Math.max(w / img.width, h / img.height)
    const iw = img.width * scale
    const ih = img.height * scale
    ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih)
    ctx.restore()
}

// Music note icon built from shapes (no emoji font needed)
function drawNote(ctx, cx, cy, s, color) {
    ctx.save()
    ctx.fillStyle = color
    ctx.strokeStyle = color
    ctx.lineWidth = s * 0.09
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.ellipse(
        cx - s * 0.12,
        cy + s * 0.28,
        s * 0.2,
        s * 0.15,
        -0.4,
        0,
        Math.PI * 2
    )
    ctx.fill()
    ctx.beginPath()
    ctx.moveTo(cx + s * 0.07, cy + s * 0.22)
    ctx.lineTo(cx + s * 0.07, cy - s * 0.32)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx + s * 0.07, cy - s * 0.32)
    ctx.quadraticCurveTo(
        cx + s * 0.34,
        cy - s * 0.22,
        cx + s * 0.28,
        cy + s * 0.04
    )
    ctx.stroke()
    ctx.restore()
}

// Album art with accent glow, border, and a note placeholder when missing
function drawArtwork(ctx, img, x, y, size, radius, accent) {
    ctx.save()
    ctx.shadowColor = hexToRgba(accent, 0.55)
    ctx.shadowBlur = 36
    rr(ctx, x, y, size, size, radius)
    ctx.fillStyle = '#0a0d16'
    ctx.fill()
    ctx.restore()

    if (img) {
        cover(ctx, img, x, y, size, size, radius)
    } else {
        ctx.save()
        rr(ctx, x, y, size, size, radius)
        ctx.clip()
        const g = ctx.createLinearGradient(x, y, x + size, y + size)
        g.addColorStop(0, mix(accent, '#000000', 0.45))
        g.addColorStop(1, mix(accent, '#000000', 0.75))
        ctx.fillStyle = g
        ctx.fillRect(x, y, size, size)
        ctx.restore()
        drawNote(
            ctx,
            x + size / 2,
            y + size / 2,
            size * 0.5,
            hexToRgba('#ffffff', 0.55)
        )
    }

    rr(ctx, x + 0.5, y + 0.5, size - 1, size - 1, radius)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.lineWidth = 1
    ctx.stroke()
}

// Little animated-looking equalizer bars
function drawEq(ctx, x, baseY, color, active = true) {
    const heights = active ? [12, 20, 9, 16] : [5, 5, 5, 5]
    ctx.fillStyle = color
    heights.forEach((h, i) => {
        rr(ctx, x + i * 7, baseY - h, 4, h, 2)
        ctx.fill()
    })
}

// ─────────────────────────────────────────────
// CARD BASE (rounded card, glow, dot grid, border)
// ─────────────────────────────────────────────

function drawBase(
    ctx,
    W,
    H,
    { accent = BLURPLE, blurImg = null, radius = 30 } = {}
) {
    ctx.save()
    rr(ctx, 0, 0, W, H, radius)
    ctx.clip()

    const bg = ctx.createLinearGradient(0, 0, W, H)
    bg.addColorStop(0, '#0c1018')
    bg.addColorStop(1, '#151a24')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, W, H)

    if (blurImg) {
        ctx.globalAlpha = 0.6
        drawBlurred(ctx, blurImg, W, H)
        ctx.globalAlpha = 1
        const veil = ctx.createLinearGradient(0, 0, 0, H)
        veil.addColorStop(0, 'rgba(10, 13, 20, 0.62)')
        veil.addColorStop(1, 'rgba(10, 13, 20, 0.88)')
        ctx.fillStyle = veil
        ctx.fillRect(0, 0, W, H)
    }

    const glowA = ctx.createRadialGradient(W * 0.88, 0, 0, W * 0.88, 0, 520)
    glowA.addColorStop(0, hexToRgba(accent, 0.28))
    glowA.addColorStop(1, hexToRgba(accent, 0))
    ctx.fillStyle = glowA
    ctx.fillRect(0, 0, W, H)

    const glowB = ctx.createRadialGradient(0, H, 0, 0, H, 420)
    glowB.addColorStop(0, hexToRgba(accent, 0.16))
    glowB.addColorStop(1, hexToRgba(accent, 0))
    ctx.fillStyle = glowB
    ctx.fillRect(0, 0, W, H)

    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
    for (let x = 14; x < W; x += 22) {
        for (let y = 14; y < H; y += 22) {
            ctx.beginPath()
            ctx.arc(x, y, 1.1, 0, Math.PI * 2)
            ctx.fill()
        }
    }
    ctx.restore()

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)'
    ctx.lineWidth = 1.5
    rr(ctx, 0.75, 0.75, W - 1.5, H - 1.5, radius)
    ctx.stroke()
}

// ─────────────────────────────────────────────
// MUSIC SOURCES (colour dot + label, no emoji needed)
// ─────────────────────────────────────────────

const SOURCES = {
    youtube: { label: 'YouTube', color: '#FF3B47' },
    'youtube music': { label: 'YouTube Music', color: '#FF3B47' },
    youtubemusic: { label: 'YouTube Music', color: '#FF3B47' },
    spotify: { label: 'Spotify', color: '#1DB954' },
    soundcloud: { label: 'SoundCloud', color: '#FF5500' },
    deezer: { label: 'Deezer', color: '#A238FF' },
    apple: { label: 'Apple Music', color: '#FA243C' },
    applemusic: { label: 'Apple Music', color: '#FA243C' },
    bandcamp: { label: 'Bandcamp', color: '#1DA0C3' },
    twitch: { label: 'Twitch', color: '#9146FF' },
    http: { label: 'HTTP Stream', color: '#8B949E' },
    local: { label: 'Local File', color: '#8B949E' },
}

function getSource(name = '') {
    const key = String(name || '').toLowerCase()
    if (SOURCES[key]) return SOURCES[key]
    if (!name) return { label: 'Unknown', color: '#8B949E' }
    return {
        label: name.charAt(0).toUpperCase() + name.slice(1),
        color: '#8B949E',
    }
}

// Works with user objects, members, "<@id>" mention strings or plain strings
function resolveRequester(requester, guild) {
    if (!requester) return 'Unknown'
    if (typeof requester === 'object') {
        return (
            requester.username ||
            requester.user?.username ||
            requester.displayName ||
            requester.tag ||
            'Unknown'
        )
    }
    const str = String(requester)
    const m = str.match(/^<@!?(\d+)>$/)
    if (m) return guild?.members.cache.get(m[1])?.user.username || 'Unknown'
    return str
}

module.exports = {
    SCALE,
    BLURPLE,
    F_REGULAR,
    F_MEDIUM,
    F_NUMBER,
    createCanvas,
    hexToRgb,
    hexToRgba,
    mix,
    mixHex,
    rr,
    fitText,
    fitFont,
    text,
    loadImg,
    loadLocal,
    loadLocalScaled,
    encodePNG,
    encodeJPEG,
    getAccent,
    cover,
    drawNote,
    drawArtwork,
    drawEq,
    drawBase,
    getSource,
    resolveRequester,
}
