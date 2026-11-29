// commands/ℹ️ Info/botinfo.js
// The single "everything about this bot" card.
//
// Consolidation note: /botstatus used to show the same system stats this
// command already rendered (uptime, memory, node/discord.js versions, ping),
// so the two were merged. The card now carries a LIVE STATUS row with CPU
// usage, RAM in use, websocket ping and connection state.

const {
    SlashCommandBuilder,
    AttachmentBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    version: rawDjsVersion,
} = require('discord.js')
const os = require('os')
const moment = require('moment')
const {
    SCALE,
    BLURPLE,
    F_REGULAR,
    F_MEDIUM,
    F_NUMBER,
    createCanvas,
    hexToRgba,
    mixHex,
    rr,
    fitFont,
    text,
    loadImg,
    drawBase,
    encodePNG,
} = require('../../utils/canvasKit')

const BOT_VERSION = 'V1.0'
const W = 934
// Extra height vs the old card: one more row for live status metrics.
const H = 576

const WS_STATES = [
    'Connected',
    'Connecting',
    'Reconnecting',
    'Idle',
    'Nearly ready',
    'Disconnected',
    'Waiting for guilds',
    'Identifying',
    'Resuming',
]

// ---------------------------------------------------------------- metrics

function cpuUsagePercent() {
    let idle = 0
    let total = 0
    for (const cpu of os.cpus()) {
        for (const t of Object.values(cpu.times)) total += t
        idle += cpu.times.idle
    }
    if (total <= 0) return 0
    return Math.max(0, Math.min(100, ((total - idle) / total) * 100))
}

function formatBytes(n) {
    const gb = n / 1024 ** 3
    return gb >= 1 ? `${gb.toFixed(2)} GB` : `${Math.round(n / 1024 ** 2)} MB`
}

function formatUptime(ms) {
    if (!ms || ms <= 0) return '0m'
    const duration = moment.duration(ms)
    const days = Math.floor(duration.asDays())
    const hours = duration.hours()
    const minutes = duration.minutes()
    const parts = []
    if (days > 0) parts.push(`${days}d`)
    if (hours > 0) parts.push(`${hours}h`)
    if (minutes > 0) parts.push(`${minutes}m`)
    return parts.length ? parts.join(' ') : '0m'
}

// ---------------------------------------------------------------- card

// Stat card: accent edge, label, value, optional bar / right hint.
function drawStatCard(ctx, x, y, w, h, stat, accent, accentLight, big) {
    rr(ctx, x, y, w, h, 18)
    const fill = ctx.createLinearGradient(x, y, x, y + h)
    fill.addColorStop(0, 'rgba(255, 255, 255, 0.075)')
    fill.addColorStop(1, 'rgba(255, 255, 255, 0.03)')
    ctx.fillStyle = fill
    ctx.fill()
    rr(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 18)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)'
    ctx.lineWidth = 1
    ctx.stroke()

    ctx.save()
    rr(ctx, x, y, w, h, 18)
    ctx.clip()
    const edge = ctx.createLinearGradient(0, y, 0, y + h)
    edge.addColorStop(0, accentLight)
    edge.addColorStop(1, accent)
    ctx.fillStyle = edge
    ctx.fillRect(x, y, 4, h)
    ctx.restore()

    const padX = 20
    text(ctx, stat.label, x + padX, y + 26, 11, accentLight, F_MEDIUM)

    ctx.font = `12px ${F_REGULAR}`
    const hintW = stat.hint ? ctx.measureText(stat.hint).width : 0
    const maxW = w - padX * 2 - (hintW ? hintW + 12 : 0)

    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'left'
    let value
    if (big) {
        value = fitFont(ctx, stat.value, maxW, 30, 18, F_NUMBER)
        ctx.fillText(value, x + padX, y + 68)
    } else {
        value = fitFont(ctx, stat.value, maxW, 20, 13, F_MEDIUM)
        ctx.fillText(value, x + padX, y + h - 20)
    }

    if (stat.hint) {
        text(
            ctx,
            stat.hint,
            x + w - padX,
            big ? y + 68 : y + h - 20,
            12,
            'rgba(255, 255, 255, 0.45)',
            F_REGULAR,
            'right'
        )
    }

    if (typeof stat.bar === 'number') {
        const bx = x + padX
        const by = y + h - 18
        const bw = w - padX * 2
        const bh = 6
        rr(ctx, bx, by, bw, bh, 3)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.1)'
        ctx.fill()

        const fw = Math.max(bh, Math.min(stat.bar, 1) * bw)
        const g = ctx.createLinearGradient(bx, 0, bx + fw, 0)
        g.addColorStop(0, accent)
        g.addColorStop(1, accentLight)
        ctx.save()
        ctx.shadowColor = hexToRgba(accent, 0.7)
        ctx.shadowBlur = 8
        rr(ctx, bx, by, fw, bh, 3)
        ctx.fillStyle = g
        ctx.fill()
        ctx.restore()
    }
}

async function renderCard(client) {
    // --- Gather stats ---
    const totalGuilds = client.guilds.cache.size
    const totalMembers = client.guilds.cache.reduce(
        (acc, guild) => acc + (guild.memberCount || 0), // unavailable guilds have no count
        0
    )
    const mem = process.memoryUsage()
    const heapUsedMB = Math.round(mem.heapUsed / 1024 / 1024)
    const heapTotalMB = Math.round(mem.heapTotal / 1024 / 1024)
    const totalGB = (os.totalmem() / 1024 / 1024 / 1024).toFixed(1)
    const freeBytes = os.freemem()
    const usedBytes = os.totalmem() - freeBytes
    const cpus = os.cpus()
    const cpuModel = (cpus[0]?.model || 'Unknown CPU')
        .replace(/\s+/g, ' ')
        .trim()
    const djsVersion = rawDjsVersion ? 'v' + rawDjsVersion : 'v14.x'
    const platform = `${os.type()} ${os.arch()}`
    const ping = Math.round(client.ws.ping)
    const wsState = WS_STATES[client.ws.status] ?? 'Unknown'

    const accent = BLURPLE
    const accentLight = mixHex(accent, 0.4)

    // --- Canvas setup (2x for crisp output) ---
    const canvas = createCanvas(W * SCALE, H * SCALE)
    const ctx = canvas.getContext('2d')
    ctx.scale(SCALE, SCALE)

    drawBase(ctx, W, H, { accent })

    // ─────────────────────────────────────
    // HEADER
    // ─────────────────────────────────────
    const avatarSize = 112
    const avatarX = 44
    const avatarY = 38
    const cx = avatarX + avatarSize / 2
    const cy = avatarY + avatarSize / 2

    const avatar = await loadImg(
        client.user.displayAvatarURL({ extension: 'png', size: 256 })
    )

    // Glowing gradient ring
    const ring = ctx.createLinearGradient(
        avatarX,
        avatarY,
        avatarX + avatarSize,
        avatarY + avatarSize
    )
    ring.addColorStop(0, accentLight)
    ring.addColorStop(1, '#B06BFF')
    ctx.save()
    ctx.shadowColor = hexToRgba(accent, 0.8)
    ctx.shadowBlur = 28
    ctx.beginPath()
    ctx.arc(cx, cy, avatarSize / 2 + 7, 0, Math.PI * 2)
    ctx.strokeStyle = ring
    ctx.lineWidth = 4.5
    ctx.stroke()
    ctx.restore()

    // Dark gap
    ctx.beginPath()
    ctx.arc(cx, cy, avatarSize / 2 + 3, 0, Math.PI * 2)
    ctx.fillStyle = '#0c1018'
    ctx.fill()

    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, avatarSize / 2, 0, Math.PI * 2)
    ctx.clip()
    if (avatar) {
        ctx.drawImage(avatar, avatarX, avatarY, avatarSize, avatarSize)
    } else {
        ctx.fillStyle = '#1e2433'
        ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize)
        text(
            ctx,
            client.user.username[0].toUpperCase(),
            cx,
            cy + 20,
            56,
            '#ffffff',
            F_MEDIUM,
            'center'
        )
    }
    ctx.restore()

    // Online status badge (bot is running, so always online)
    ctx.beginPath()
    ctx.arc(
        cx + avatarSize * 0.355,
        cy + avatarSize * 0.355,
        16,
        0,
        Math.PI * 2
    )
    ctx.fillStyle = '#0c1018'
    ctx.fill()
    ctx.beginPath()
    ctx.arc(
        cx + avatarSize * 0.355,
        cy + avatarSize * 0.355,
        11,
        0,
        Math.PI * 2
    )
    ctx.fillStyle = '#23A55A'
    ctx.fill()

    // Eyebrow label + underline
    const textX = 190
    text(ctx, 'BOT INFORMATION', textX, 62, 13, accentLight, F_NUMBER)
    const ul = ctx.createLinearGradient(textX, 0, textX + 46, 0)
    ul.addColorStop(0, accentLight)
    ul.addColorStop(1, accent)
    ctx.fillStyle = ul
    rr(ctx, textX, 70, 46, 3, 2)
    ctx.fill()

    // Bot name
    const name = fitFont(ctx, client.user.username, 500, 46, 28, F_MEDIUM)
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'left'
    ctx.fillText(name, textX, 120)

    text(
        ctx,
        `Serving ${totalGuilds.toLocaleString()} servers  ·  ${totalMembers.toLocaleString()} users`,
        textX,
        150,
        15,
        'rgba(255, 255, 255, 0.6)',
        F_MEDIUM
    )

    // Ping pill (colour shows latency health)
    const pingColor =
        ping < 0
            ? '#80848E'
            : ping < 150
              ? '#23A55A'
              : ping < 300
                ? '#F0B232'
                : '#F23F43'
    const pingLabel = ping < 0 ? 'PING --' : `PING ${ping} MS`
    ctx.font = `14px ${F_NUMBER}`
    const pw = ctx.measureText(pingLabel).width + 56
    const ph = 40
    const px = W - 44 - pw
    const py = 52
    rr(ctx, px, py, pw, ph, ph / 2)
    ctx.fillStyle = hexToRgba(pingColor, 0.14)
    ctx.fill()
    ctx.strokeStyle = hexToRgba(pingColor, 0.5)
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(px + 22, py + ph / 2, 5, 0, Math.PI * 2)
    ctx.fillStyle = pingColor
    ctx.fill()
    text(ctx, pingLabel, px + 36, py + 25, 14, '#ffffff', F_NUMBER)

    // Header separator
    const sep = ctx.createLinearGradient(34, 0, W - 34, 0)
    sep.addColorStop(0, 'rgba(255, 255, 255, 0)')
    sep.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)')
    sep.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = sep
    ctx.fillRect(34, 176, W - 68, 1)

    // ─────────────────────────────────────
    // STAT CARDS
    // ─────────────────────────────────────
    const gx = 34
    const gw = W - 68
    const gap = 14
    const colW = (gw - gap * 3) / 4

    // Row A — big numbers
    const rowAY = 194
    const rowAH = 98
    const heapRatio = heapTotalMB > 0 ? heapUsedMB / heapTotalMB : 0

    const rowA = [
        { label: 'SERVERS', value: totalGuilds.toLocaleString() },
        { label: 'TOTAL USERS', value: totalMembers.toLocaleString() },
        { label: 'UPTIME', value: formatUptime(client.uptime) },
        {
            label: 'MEMORY (HEAP)',
            value: `${heapUsedMB} MB`,
            bar: heapRatio,
            hint: `of ${heapTotalMB} MB`,
        },
    ]
    rowA.forEach((stat, i) => {
        drawStatCard(
            ctx,
            gx + i * (colW + gap),
            rowAY,
            colW,
            rowAH,
            stat,
            accent,
            accentLight,
            true
        )
    })

    // Row B — system versions
    const rowBY = rowAY + rowAH + 14
    const rowBH = 72
    const rowB = [
        { label: 'NODE.JS', value: process.version },
        { label: 'DISCORD.JS', value: djsVersion },
        { label: 'PLATFORM', value: platform },
        { label: 'CPU CORES', value: `${cpus.length} cores` },
    ]
    rowB.forEach((stat, i) => {
        drawStatCard(
            ctx,
            gx + i * (colW + gap),
            rowBY,
            colW,
            rowBH,
            stat,
            accent,
            accentLight,
            false
        )
    })

    // Row C — CPU model (full width)
    const rowCY = rowBY + rowBH + 14
    const rowCH = 62
    drawStatCard(
        ctx,
        gx,
        rowCY,
        gw,
        rowCH,
        { label: 'CPU MODEL', value: cpuModel, hint: `${totalGB} GB RAM` },
        accent,
        accentLight,
        false
    )

    // Row D — live status (merged in from the retired /botstatus command)
    const rowDY = rowCY + rowCH + 14
    const rowDH = 72
    const rowD = [
        { label: 'CPU USAGE', value: `${cpuUsagePercent().toFixed(1)}%` },
        {
            label: 'RAM IN USE',
            value: formatBytes(usedBytes),
            hint: `of ${formatBytes(os.totalmem())}`,
        },
        { label: 'WEBSOCKET', value: ping < 0 ? '-- ms' : `${ping} ms` },
        { label: 'WS STATE', value: wsState },
    ]
    rowD.forEach((stat, i) => {
        drawStatCard(
            ctx,
            gx + i * (colW + gap),
            rowDY,
            colW,
            rowDH,
            stat,
            accent,
            accentLight,
            false
        )
    })

    // Footer
    text(
        ctx,
        `Zeltux Bot ${BOT_VERSION}  ·  Powered by discord.js`,
        W / 2,
        H - 16,
        12,
        'rgba(255, 255, 255, 0.4)',
        F_MEDIUM,
        'center'
    )

    return encodePNG(canvas) // async: sync toBuffer() froze the event loop ~0.5 s per card
}

// ---------------------------------------------------------------- command

module.exports = {
    data: new SlashCommandBuilder()
        .setName('botinfo')
        .setDescription('Displays information about the bot as a canvas card.'),

    async execute(interaction) {
        const { client } = interaction

        // Avatar download + rendering may exceed 3 seconds
        await interaction.deferReply()

        try {
            const buffer = await renderCard(client)

            const attachment = new AttachmentBuilder(buffer, {
                name: 'botinfo.png',
            })

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setLabel('Source Code')
                    .setURL('https://github.com/RedolentHalo/Zeltux.git')
                    .setStyle(ButtonStyle.Link),
                new ButtonBuilder()
                    .setLabel('Website')
                    .setURL('https://zeltux.tech')
                    .setStyle(ButtonStyle.Link)
            )

            await interaction.editReply({
                files: [attachment],
                components: [row],
            })
        } catch (error) {
            console.error('[botinfo] card render failed:', error)
            await interaction
                .editReply(
                    'Could not render the bot info card right now. Please try again later.'
                )
                .catch(() => {})
        }
    },
}

module.exports.renderCard = renderCard
