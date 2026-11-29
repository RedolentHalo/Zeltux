// utils/captcha.js
// Harder distorted-text captcha for the verification gate.
// Uses @napi-rs/canvas to render an 8-char alphanumeric challenge
// with wave distortion, heavy noise, per-character scaling/rotation/color,
// and a second distortion pass that partially obscures the characters.
//
// await generateCaptcha() returns { text, pngBuffer, options }
// - text: the correct answer
// - pngBuffer: the captcha image
// - options: array of 4 strings (1 correct + 3 decoys) for multiple-choice buttons

const { createCanvas, GlobalFonts } = require('@napi-rs/canvas')
const path = require('path')

try {
    GlobalFonts.registerFromPath(
        path.join(__dirname, 'Poppins-Medium.ttf'),
        'PoppinsMedium'
    )
} catch {}

const CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const LENGTH = 8

function randInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min
}
function pickChar() {
    return CHARSET[randInt(0, CHARSET.length - 1)]
}
function pickStr(n) {
    return Array.from({ length: n }, pickChar).join('')
}

const TEXT_COLORS = [
    '#f87171',
    '#fbbf24',
    '#34d399',
    '#60a5fa',
    '#a78bfa',
    '#f472b6',
    '#fb923c',
    '#2dd4bf',
]

// Generate 3 decoy answers that are similar to the correct one (1-2 chars different)
function generateDecoys(correct) {
    const decoys = new Set()
    while (decoys.size < 3) {
        const arr = correct.split('')
        const changes = randInt(1, 3)
        for (let i = 0; i < changes; i++) {
            const idx = randInt(0, arr.length - 1)
            arr[idx] = pickChar()
        }
        const decoy = arr.join('')
        if (decoy !== correct) decoys.add(decoy)
    }
    // Shuffle correct + decoys
    const all = [correct, ...decoys]
    for (let i = all.length - 1; i > 0; i--) {
        const j = randInt(0, i)
        ;[all[i], all[j]] = [all[j], all[i]]
    }
    return all
}

/**
 * Generate a harder captcha image + multiple-choice options.
 * PNG encoding runs off the main thread (canvas.encode) so it never blocks the event loop.
 * @returns {Promise<{ text: string, pngBuffer: Buffer, options: string[] }>}
 */
async function generateCaptcha() {
    const text = pickStr(LENGTH)
    const width = 520
    const height = 180
    const canvas = createCanvas(width, height)
    const ctx = canvas.getContext('2d')

    // Background: dark gradient with a radial accent
    const bg = ctx.createLinearGradient(0, 0, width, height)
    bg.addColorStop(0, '#0d1117')
    bg.addColorStop(0.5, '#161b22')
    bg.addColorStop(1, '#0d1117')
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, width, height)

    // Radial noise pattern
    const radial = ctx.createRadialGradient(
        width / 2,
        height / 2,
        20,
        width / 2,
        height / 2,
        width / 2
    )
    radial.addColorStop(0, 'rgba(88, 101, 242, 0.08)')
    radial.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.fillStyle = radial
    ctx.fillRect(0, 0, width, height)

    // Random background rectangles (adds texture that complicates OCR segmentation)
    for (let i = 0; i < 30; i++) {
        ctx.fillStyle = `rgba(${randInt(20, 60)},${randInt(20, 60)},${randInt(20, 60)},${randInt(10, 30) / 100})`
        ctx.fillRect(
            randInt(0, width),
            randInt(0, height),
            randInt(10, 40),
            randInt(2, 8)
        )
    }

    // Heavy noise lines (15 bezier curves)
    for (let i = 0; i < 15; i++) {
        ctx.strokeStyle = `rgba(${randInt(60, 200)},${randInt(60, 200)},${randInt(60, 200)},${randInt(20, 50) / 100})`
        ctx.lineWidth = randInt(1, 3)
        ctx.beginPath()
        ctx.moveTo(randInt(0, width), randInt(0, height))
        ctx.bezierCurveTo(
            randInt(0, width),
            randInt(0, height),
            randInt(0, width),
            randInt(0, height),
            randInt(0, width),
            randInt(0, height)
        )
        ctx.stroke()
    }

    // Salt-and-pepper noise dots (400)
    for (let i = 0; i < 400; i++) {
        ctx.fillStyle = `rgba(${randInt(80, 220)},${randInt(80, 220)},${randInt(80, 220)},${randInt(20, 60) / 100})`
        ctx.fillRect(randInt(0, width), randInt(0, height), 2, 2)
    }

    // Characters with wave distortion, scaling, rotation, and color variation
    const charWidth = Math.floor(width / (LENGTH + 1))
    const baseFontSize = Math.floor(height * 0.55)

    for (let i = 0; i < LENGTH; i++) {
        const char = text[i]
        const x = charWidth * (i + 1) - Math.floor(charWidth * 0.5)
        // Wave distortion: sinusoidal vertical offset
        const waveOffset =
            Math.sin(
                (i / LENGTH) * Math.PI * 2 + (randInt(0, 360) * Math.PI) / 180
            ) * 18
        const y = Math.floor(height / 2) + waveOffset + randInt(-8, 8)
        const angle = (randInt(-35, 35) * Math.PI) / 180
        const scale = 0.8 + Math.random() * 0.4 // 0.8x to 1.2x

        ctx.save()
        ctx.translate(x, y)
        ctx.rotate(angle)
        ctx.scale(scale, scale)
        ctx.font = `bold ${baseFontSize}px "PoppinsMedium", sans-serif`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'

        // White outline + colored fill — doubles OCR segmentation work
        ctx.lineWidth = 4
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)'
        ctx.strokeText(char, 0, 0)
        ctx.fillStyle = TEXT_COLORS[i % TEXT_COLORS.length]
        ctx.fillText(char, 0, 0)
        ctx.restore()
    }

    // Second distortion pass: squiggly lines OVER the text (breaks character outlines)
    for (let i = 0; i < 8; i++) {
        ctx.strokeStyle = `rgba(${randInt(100, 220)},${randInt(100, 220)},${randInt(100, 220)},${randInt(40, 70) / 100})`
        ctx.lineWidth = randInt(1, 4)
        ctx.beginPath()
        ctx.moveTo(0, randInt(0, height))
        let x = 0
        while (x < width) {
            x += randInt(15, 50)
            ctx.lineTo(x, randInt(0, height))
        }
        ctx.stroke()
    }

    // Wave distortion overlay (horizontal sinusoidal lines)
    for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = `rgba(${randInt(60, 120)},${randInt(60, 120)},${randInt(60, 120)},0.3)`
        ctx.lineWidth = 1
        ctx.beginPath()
        const baseY = randInt(20, height - 20)
        for (let x = 0; x < width; x += 2) {
            const y = baseY + Math.sin((x / width) * Math.PI * 4 + i) * 12
            if (x === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
        }
        ctx.stroke()
    }

    // Border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)'
    ctx.lineWidth = 2
    ctx.strokeRect(1, 1, width - 2, height - 2)

    // Generate multiple-choice options
    const options = generateDecoys(text)

    return { text, pngBuffer: await canvas.encode('png'), options }
}

module.exports = { generateCaptcha, CHARSET, LENGTH }
