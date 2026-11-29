const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js')
const fs = require('fs')
const path = require('path')
const { createCanvas, GlobalFonts } = require('@napi-rs/canvas')
const { buildContainer, replyError } = require('../../utils/embeds')
const { encodePNG } = require('../../utils/canvasKit')
const {
    plain,
    segsWidth,
    drawSegs,
    wrapLines,
} = require('../../utils/pixelFont')

// Optional TTFs, only used as a fallback for non-ASCII characters.
// utils/Minecraft.ttf does not ship; existsSync skips it and Poppins is used.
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

module.exports = {
    data: new SlashCommandBuilder()
        .setName('achievement')
        .setDescription('Generate a Minecraft-style achievement')
        .addStringOption((option) =>
            option
                .setName('icon')
                .setDescription('Select an achievement icon.')
                .setRequired(true)
                .addChoices(
                    { name: 'Grass', value: '1' },
                    { name: 'Diamond', value: '2' },
                    { name: 'Diamond Sword', value: '3' },
                    { name: 'Creeper', value: '4' },
                    { name: 'Pig', value: '5' },
                    { name: 'TNT', value: '6' },
                    { name: 'Cookie', value: '7' },
                    { name: 'Heart', value: '8' },
                    { name: 'Bed', value: '9' },
                    { name: 'Cake', value: '10' }
                )
        )
        .addStringOption((option) =>
            option
                .setName('title')
                .setDescription('The achievement title (e.g. "Getting Wood")')
                .setRequired(true)
                .setMaxLength(50)
        )
        .addStringOption((option) =>
            option
                .setName('text')
                .setDescription('The achievement description text')
                .setRequired(true)
                .setMaxLength(100)
        ),

    async execute(interaction) {
        const icon = interaction.options.getString('icon')
        const title = interaction.options.getString('title')
        const text = interaction.options.getString('text')

        try {
            const buffer = await renderAchievement(icon, title, text)
            const attachment = new AttachmentBuilder(buffer, {
                name: 'achievement.png',
            })

            const { containers, flags } = buildContainer({
                color: 'success',
                title: '🏆 Achievement Get!',
                imageUrl: 'attachment://achievement.png',
            })

            return await interaction.reply({
                components: containers,
                files: [attachment],
                flags,
            })
        } catch (err) {
            console.error('[achievement] Render failed:', err)
            return replyError(
                interaction,
                'Could not generate that achievement. Please try again.'
            )
        }
    },
}

// ---------------------------------------------------------------------------
// Pixel-art item sprites (12x12). '.' = transparent. Each icon has its own
// palette and a glow colour used behind it in the slot.
// ---------------------------------------------------------------------------
const SPRITES = {
    // Grass block
    1: {
        glow: '#7CB342',
        pal: { G: '#5cae3a', g: '#468a2c', D: '#8b5a2b', d: '#6b4423' },
        rows: [
            'GGGGGGGGGGGG',
            'GgGGGGgGGGgG',
            'GGgGGGGGgGGG',
            'DGGDDGGGDDGD',
            'DDDDDDdDDDDD',
            'DdDDDDDDDdDD',
            'DDDDdDDDDDDD',
            'DDDDDDDdDDDD',
            'dDDDDdDDDDDd',
            'DDdDDDDDdDDD',
            'DDDDDDdDDDDD',
            'dddddddddddd',
        ],
    },
    // Diamond
    2: {
        glow: '#4DD0E1',
        pal: { k: '#0b6b66', W: '#d9fff9', C: '#4aedd9', c: '#2cc3b4' },
        rows: [
            '............',
            '...kkkkkk...',
            '..kWCCCCck..',
            '.kWCCccCCck.',
            'kCCCCccCCCck',
            'kCCCCCCCCcck',
            '.kCCCCCCCck.',
            '..kCCCCCck..',
            '...kCCCCk...',
            '....kCCk....',
            '.....kk.....',
            '............',
        ],
    },
    // Diamond sword
    3: {
        glow: '#42A5F5',
        pal: {
            W: '#dffffa',
            C: '#4aedd9',
            c: '#1fa89c',
            G: '#9aa0a6',
            B: '#8b5a2b',
            P: '#6b4423',
        },
        rows: [
            '..........WC',
            '.........WCc',
            '........WCc.',
            '.......WCc..',
            '...G..WCc...',
            '....GWCc....',
            '.....G......',
            '....B.G.....',
            '...B...G....',
            '..B.........',
            '.P..........',
            '............',
        ],
    },
    // Creeper face
    4: {
        glow: '#66BB6A',
        pal: { A: '#5da545', a: '#4a8a37', '#': '#0d0d0d' },
        rows: [
            'AaAAAaAAaAAA',
            'AAaAAAAaAAaA',
            'aAAAaAAAAaAA',
            'AA###AA###AA',
            'AA###AA###AA',
            'AAAAA##AAAAA',
            'AAAA####AAAA',
            'AAAA####AAAA',
            'AAAA#AA#AAAA',
            'AaAAAAAAAaAA',
            'AAAaAAaAAAaA',
            'aAAAAAAaAAAA',
        ],
    },
    // Pig face
    5: {
        glow: '#FF8A65',
        pal: {
            P: '#f0a0a0',
            p: '#d98080',
            S: '#e88e8e',
            n: '#8b3a3a',
            E: '#3b2a5a',
            W: '#ffffff',
        },
        rows: [
            'ppPPPPPPPPpp',
            'ppPPPPPPPPpp',
            'PPEWPPPPWEPP',
            'PPPPPPPPPPPP',
            'PPPPPPPPPPPP',
            'PPPSSSSSSPPP',
            'PPPSnSSnSPPP',
            'PPPSSSSSSPPP',
            'PPPPPPPPPPPP',
            'PPPPPPPPPPPP',
            'pppppppppppp',
            'pppppppppppp',
        ],
    },
    // TNT
    6: {
        glow: '#EF5350',
        pal: {
            R: '#d83a2e',
            r: '#9a2018',
            q: '#b72a20',
            W: '#f2f2f2',
            K: '#1a1a1a',
        },
        rows: [
            'rrrrrrrrrrrr',
            'RRRqRRRRqRRR',
            'RRRqRRRRqRRR',
            'RRRqRRRRqRRR',
            'WWWWWWWWWWWW',
            'WKKKWKKKWKKK',
            'WWKWWKWKWWKW',
            'WWKWWKWKWWKW',
            'WWWWWWWWWWWW',
            'RRRqRRRRqRRR',
            'RRRqRRRRqRRR',
            'rrrrrrrrrrrr',
        ],
    },
    // Cookie
    7: {
        glow: '#D4A574',
        pal: { k: '#8a5a2a', T: '#d9a15b', t: '#b87b3a', c: '#5a3418' },
        rows: [
            '...kkkkkk...',
            '..kTTTTTTk..',
            '.kTTTcTTTTk.',
            'kTTTTTTtTTTk',
            'kTcTTTTTTcTk',
            'kTTTTtTTTTTk',
            'kTTTTTTcTTTk',
            'kTtTTTTTTTTk',
            '.kTTcTTTtTk.',
            '..kTTTcTTTk.',
            '...kkkkkk...',
            '............',
        ],
    },
    // Heart
    8: {
        glow: '#EF5350',
        pal: { k: '#5a0f0f', R: '#e83b3b', r: '#a82020', W: '#ffb0b0' },
        rows: [
            '.kkkk..kkkk.',
            'kRRRRkkRRRRk',
            'kRWWRRRRRRRk',
            'kRWRRRRRRRRk',
            'kRRRRRRRRRRk',
            'kRRRRRRRRRrk',
            '.kRRRRRRRrk.',
            '..kRRRRRrk..',
            '...kRRRrk...',
            '....kRrk....',
            '.....kk.....',
            '............',
        ],
    },
    // Bed
    9: {
        glow: '#AB47BC',
        pal: {
            R: '#c0392b',
            r: '#8e2a20',
            W: '#f2f2f2',
            w: '#c8c8c8',
            B: '#8b5a2b',
            b: '#6b4423',
        },
        rows: [
            '............',
            '............',
            'BB..........',
            'BB..........',
            'BBwwwwRRRRRR',
            'BBWWWWRRRRRR',
            'BBrrrrrrrrrr',
            'BBBBBBBBBBBB',
            'BB........BB',
            'bb........bb',
            '............',
            '............',
        ],
    },
    // Cake
    10: {
        glow: '#FFB74D',
        pal: {
            W: '#fff3e0',
            P: '#f48fb1',
            B: '#8b5a2b',
            b: '#6b4423',
            R: '#d32f2f',
            T: '#cfd8dc',
            t: '#90a4ae',
        },
        rows: [
            '............',
            '..RR..RR....',
            '..RR..RR....',
            'WWWWWWWWWWWW',
            'WWWWWWWWWWWW',
            'PPPPPPPPPPPP',
            'PPPPPPPPPPPP',
            'BBBBBBBBBBBB',
            'BbBBBbBBBbBB',
            'BBBBBBBBBBBB',
            'tttttttttttt',
            'TTTTTTTTTTTT',
        ],
    },
}

// ---------------------------------------------------------------------------
// Drawing helpers
// ---------------------------------------------------------------------------
const U = 3 // logical px per font pixel
const SCALE = 2 // supersampling for crisp output
const M = 14 // transparent margin (room for the glow)
const PAD = 20
const SLOT = 72
const STEP = 3 // size of the pixel-stair corner cuts

// Rectangle with stair-stepped (pixel) corners
function stairPath(ctx, x, y, w, h, s) {
    ctx.beginPath()
    ctx.moveTo(x + 2 * s, y)
    ctx.lineTo(x + w - 2 * s, y)
    ctx.lineTo(x + w - 2 * s, y + s)
    ctx.lineTo(x + w - s, y + s)
    ctx.lineTo(x + w - s, y + 2 * s)
    ctx.lineTo(x + w, y + 2 * s)
    ctx.lineTo(x + w, y + h - 2 * s)
    ctx.lineTo(x + w - s, y + h - 2 * s)
    ctx.lineTo(x + w - s, y + h - s)
    ctx.lineTo(x + w - 2 * s, y + h - s)
    ctx.lineTo(x + w - 2 * s, y + h)
    ctx.lineTo(x + 2 * s, y + h)
    ctx.lineTo(x + 2 * s, y + h - s)
    ctx.lineTo(x + s, y + h - s)
    ctx.lineTo(x + s, y + h - 2 * s)
    ctx.lineTo(x, y + h - 2 * s)
    ctx.lineTo(x, y + 2 * s)
    ctx.lineTo(x + s, y + 2 * s)
    ctx.lineTo(x + s, y + s)
    ctx.lineTo(x + 2 * s, y + s)
    ctx.closePath()
}

function drawSprite(ctx, sprite, x, y, s) {
    const off = Math.round(s * 0.6)
    // soft drop shadow first
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)'
    sprite.rows.forEach((row, r) => {
        for (let c = 0; c < row.length; c++) {
            if (row[c] !== '.')
                ctx.fillRect(x + c * s + off, y + r * s + off, s, s)
        }
    })
    sprite.rows.forEach((row, r) => {
        for (let c = 0; c < row.length; c++) {
            const col = sprite.pal[row[c]]
            if (row[c] === '.' || !col) continue
            ctx.fillStyle = col
            ctx.fillRect(x + c * s, y + r * s, s, s)
        }
    })
}

// Inventory-slot style frame with a coloured glow inside
function drawSlot(ctx, x, y, size, glow) {
    ctx.fillStyle = '#373737'
    ctx.fillRect(x, y, size, size)
    ctx.fillStyle = '#c6c6d0'
    ctx.fillRect(x + 3, y + 3, size - 3, size - 3)
    const ix = x + 3
    const iy = y + 3
    const is = size - 6
    const g = ctx.createRadialGradient(
        ix + is / 2,
        iy + is / 2,
        4,
        ix + is / 2,
        iy + is / 2,
        is * 0.75
    )
    g.addColorStop(0, glow)
    g.addColorStop(1, '#14141a')
    ctx.fillStyle = '#14141a'
    ctx.fillRect(ix, iy, is, is)
    ctx.save()
    ctx.globalAlpha = 0.6
    ctx.fillStyle = g
    ctx.fillRect(ix, iy, is, is)
    ctx.restore()
}

// Pixel "+" sparkle
function drawSparkle(ctx, cx, cy, arm, color) {
    ctx.fillStyle = color
    for (let k = -arm; k <= arm; k++) {
        ctx.fillRect(cx + k * 3 - 1, cy - 1, 3, 3)
        if (k !== 0) ctx.fillRect(cx - 1, cy + k * 3 - 1, 3, 3)
    }
}

// ---------------------------------------------------------------------------
// Main renderer
// ---------------------------------------------------------------------------
async function renderAchievement(icon, title, text) {
    const sprite = SPRITES[icon] || SPRITES['2']
    const accent = sprite.glow
    const scratch = createCanvas(1, 1).getContext('2d')

    // --- text layout ---
    const textOffset = PAD + SLOT + 20 // from panel left edge
    const maxTextW = 800 - textOffset - 28
    const header = 'Achievement Get!'
    const titleLines = wrapLines(scratch, title, maxTextW, 2, U)
    const descLines = wrapLines(scratch, text, maxTextW, 3, U)

    const lineH = 9 * U
    const items = []
    let y = 0
    items.push({ str: header, color: '#FFFF55', top: y })
    y += lineH + 6
    titleLines.forEach((l) => {
        items.push({ str: l, color: '#FFFFFF', top: y })
        y += lineH
    })
    y += 4
    descLines.forEach((l) => {
        items.push({ str: l, color: '#AAAAAA', top: y })
        y += lineH
    })
    const blockH = items[items.length - 1].top + 8 * U

    const widest = Math.max(
        ...items.map((it) => segsWidth(scratch, plain(it.str), U))
    )
    const panelW = Math.max(440, Math.ceil(textOffset + widest + 28))
    const panelH = Math.max(112, blockH + PAD * 2)
    const W = panelW + M * 2
    const H = panelH + M * 2

    const canvas = createCanvas(W * SCALE, H * SCALE)
    const ctx = canvas.getContext('2d')
    ctx.scale(SCALE, SCALE)
    ctx.imageSmoothingEnabled = false

    const px = M
    const py = M

    // --- outer glow + coloured border ---
    ctx.save()
    ctx.shadowColor = accent
    ctx.shadowBlur = 20
    ctx.fillStyle = accent
    stairPath(ctx, px, py, panelW, panelH, STEP)
    ctx.fill()
    ctx.restore()

    ctx.fillStyle = accent
    stairPath(ctx, px, py, panelW, panelH, STEP)
    ctx.fill()

    // dark rim then the panel body
    ctx.fillStyle = '#0b0b0f'
    stairPath(ctx, px + 3, py + 3, panelW - 6, panelH - 6, STEP)
    ctx.fill()

    const bx = px + 6
    const by = py + 6
    const bw = panelW - 12
    const bh = panelH - 12
    const body = ctx.createLinearGradient(0, by, 0, by + bh)
    body.addColorStop(0, '#34343f')
    body.addColorStop(1, '#15151b')
    ctx.fillStyle = body
    stairPath(ctx, bx, by, bw, bh, STEP)
    ctx.fill()

    // subtle scanlines + top highlight, clipped to the body
    ctx.save()
    stairPath(ctx, bx, by, bw, bh, STEP)
    ctx.clip()
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)'
    for (let yy = by; yy < by + bh; yy += 6) ctx.fillRect(bx, yy, bw, 3)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
    ctx.fillRect(bx, by, bw, 3)
    // soft accent wash from the icon side
    const wash = ctx.createLinearGradient(bx, 0, bx + bw * 0.6, 0)
    wash.addColorStop(0, accent)
    wash.addColorStop(1, 'rgba(0, 0, 0, 0)')
    ctx.globalAlpha = 0.16
    ctx.fillStyle = wash
    ctx.fillRect(bx, by, bw, bh)
    ctx.restore()

    // --- icon slot + sprite ---
    const slotX = px + PAD
    const slotY = Math.round(py + (panelH - SLOT) / 2)
    drawSlot(ctx, slotX, slotY, SLOT, accent)
    const texel = 5 // 12 texels * 5 = 60px
    const spriteSize = 12 * texel
    drawSprite(
        ctx,
        sprite,
        slotX + Math.round((SLOT - spriteSize) / 2),
        slotY + Math.round((SLOT - spriteSize) / 2),
        texel
    )

    // sparkles around the slot
    drawSparkle(ctx, slotX + SLOT - 4, slotY + 6, 2, 'rgba(255, 255, 255, 0.9)')
    drawSparkle(
        ctx,
        slotX + 8,
        slotY + SLOT - 8,
        1,
        'rgba(255, 255, 160, 0.85)'
    )
    drawSparkle(ctx, px + panelW - 30, py + 24, 1, 'rgba(255, 255, 255, 0.55)')

    // --- text ---
    const textX = px + textOffset
    const textTop = Math.round(py + (panelH - blockH) / 2)
    for (const it of items) {
        drawSegs(ctx, plain(it.str, it.color), textX, textTop + it.top, U)
    }

    return encodePNG(canvas)
}

module.exports.renderAchievement = renderAchievement
