const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js')
const { replyError } = require('../../utils/embeds')
const { formatTime } = require('../../utils/utils')
const {
    SCALE,
    F_REGULAR,
    F_MEDIUM,
    F_NUMBER,
    createCanvas,
    hexToRgba,
    mixHex,
    rr,
    fitText,
    fitFont,
    text,
    loadImg,
    getAccent,
    drawArtwork,
    drawEq,
    drawBase,
    getSource,
    resolveRequester,
    encodePNG,
} = require('../../utils/canvasKit')

const W = 934
const H = 468
const PAD = 44

module.exports = {
    data: new SlashCommandBuilder()
        .setName('nowplaying')
        .setDescription('Show information about the currently playing track'),

    async execute(interaction) {
        const client = interaction.client
        const player = client.lavalink.players.get(interaction.guild.id)

        if (!player || !player.queue.current) {
            return replyError(interaction, 'Nothing is playing right now!')
        }

        // Downloading artwork can take a moment
        await interaction.deferReply()

        try {
            const attachment = await buildNowPlayingImage(
                player,
                interaction.guild
            )
            return interaction.editReply({ files: [attachment] })
        } catch (error) {
            console.error('[NOWPLAYING]', error)
            return replyError(
                interaction,
                'Could not render the now playing card.'
            )
        }
    },
}

async function buildNowPlayingImage(player, guild) {
    const current = player.queue.current
    const upcoming = player.queue.tracks || []
    const queueLength = upcoming.length
    const info = current.info

    const artwork = await loadImg(info.artworkUrl)
    const accent = getAccent(artwork)
    const accentLight = mixHex(accent, 0.4)

    const isStream = !!info.isStream
    const duration = info.duration || 0
    const position = player.position || 0
    const ratio = isStream
        ? 1
        : duration > 0
          ? Math.min(Math.max(position / duration, 0), 1)
          : 0
    const paused = !!player.paused
    const source = getSource(info.sourceName)

    const canvas = createCanvas(W * SCALE, H * SCALE)
    const ctx = canvas.getContext('2d')
    ctx.scale(SCALE, SCALE)

    drawBase(ctx, W, H, { accent, blurImg: artwork })

    // ─────────────────────────────────────
    // ARTWORK
    // ─────────────────────────────────────
    const artSize = 232
    drawArtwork(ctx, artwork, PAD, PAD, artSize, 28, accent)

    // ─────────────────────────────────────
    // RIGHT COLUMN
    // ─────────────────────────────────────
    const RX = PAD + artSize + 34
    const RW = W - PAD - RX

    // "NOW PLAYING" label with equalizer
    drawEq(ctx, RX, 66, accentLight, !paused)
    text(ctx, 'NOW PLAYING', RX + 36, 63, 14, accentLight, F_NUMBER)

    // Status pill
    const pillW = 104
    const pillH = 30
    const pillX = RX + RW - pillW
    const pillY = 40
    const statusColor = paused ? '#F0B232' : '#23A55A'
    rr(ctx, pillX, pillY, pillW, pillH, pillH / 2)
    ctx.fillStyle = hexToRgba(statusColor, 0.16)
    ctx.fill()
    ctx.strokeStyle = hexToRgba(statusColor, 0.5)
    ctx.lineWidth = 1
    ctx.stroke()

    if (paused) {
        // pause icon
        ctx.fillStyle = statusColor
        rr(ctx, pillX + 17, pillY + 9, 4, 12, 1.5)
        ctx.fill()
        rr(ctx, pillX + 25, pillY + 9, 4, 12, 1.5)
        ctx.fill()
    } else {
        // play icon
        ctx.fillStyle = statusColor
        ctx.beginPath()
        ctx.moveTo(pillX + 17, pillY + 8)
        ctx.lineTo(pillX + 17, pillY + 22)
        ctx.lineTo(pillX + 29, pillY + 15)
        ctx.closePath()
        ctx.fill()
    }
    text(
        ctx,
        paused ? 'PAUSED' : 'PLAYING',
        pillX + 38,
        pillY + 20,
        12,
        statusColor,
        F_MEDIUM
    )

    // Title
    const title = fitFont(
        ctx,
        info.title || 'Unknown Track',
        RW,
        40,
        26,
        F_MEDIUM
    )
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'left'
    ctx.fillText(title, RX, 124)

    // Artist
    ctx.font = `22px ${F_REGULAR}`
    ctx.fillStyle = 'rgba(255, 255, 255, 0.75)'
    ctx.fillText(fitText(ctx, info.author || 'Unknown Artist', RW), RX, 158)

    // Requester
    const requester = resolveRequester(current.userData?.requester, guild)
    ctx.font = `15px ${F_REGULAR}`
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
    ctx.fillText(fitText(ctx, `Requested by ${requester}`, RW), RX, 186)

    // ── Progress bar ──
    const barY = 216
    const barH = 10
    rr(ctx, RX, barY, RW, barH, barH / 2)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'
    ctx.fill()

    const fillW = Math.max(barH, ratio * RW)
    const fillGrad = ctx.createLinearGradient(RX, 0, RX + fillW, 0)
    fillGrad.addColorStop(0, accent)
    fillGrad.addColorStop(1, accentLight)

    ctx.save()
    ctx.shadowColor = hexToRgba(accent, 0.7)
    ctx.shadowBlur = 14
    rr(ctx, RX, barY, fillW, barH, barH / 2)
    ctx.fillStyle = fillGrad
    ctx.fill()
    ctx.restore()

    // Knob
    if (!isStream) {
        ctx.save()
        ctx.shadowColor = hexToRgba(accentLight, 0.9)
        ctx.shadowBlur = 12
        ctx.beginPath()
        ctx.arc(RX + fillW - barH / 2, barY + barH / 2, 8, 0, Math.PI * 2)
        ctx.fillStyle = '#ffffff'
        ctx.fill()
        ctx.restore()
    }

    // Times
    if (isStream) {
        rr(ctx, RX, 238, 64, 24, 12)
        ctx.fillStyle = 'rgba(242, 63, 67, 0.18)'
        ctx.fill()
        ctx.beginPath()
        ctx.arc(RX + 16, 250, 4.5, 0, Math.PI * 2)
        ctx.fillStyle = '#F23F43'
        ctx.fill()
        text(ctx, 'LIVE', RX + 27, 255, 12, '#FF6B6F', F_MEDIUM)
    } else {
        text(ctx, formatTime(position), RX, 254, 15, '#ffffff', F_MEDIUM)
        text(
            ctx,
            formatTime(duration),
            RX + RW,
            254,
            15,
            'rgba(255, 255, 255, 0.55)',
            F_MEDIUM,
            'right'
        )
    }

    // ─────────────────────────────────────
    // INFO GRID (4 x 2)
    // ─────────────────────────────────────
    const gap = 12
    const cellW = (W - PAD * 2 - gap * 3) / 4
    const cellH = 54
    const row1Y = 306
    const row2Y = row1Y + cellH + 10

    const autoplay = player.get?.('autoplay') === true
    const loop = String(player.repeatMode || 'off')
    const nextTrack = upcoming[0]?.info?.title

    const cells = [
        { label: 'SOURCE', value: source.label, dot: source.color },
        { label: 'QUALITY', value: getQualityInfo(current) },
        { label: 'VOLUME', value: `${player.volume}%` },
        { label: 'LOOP', value: loop.charAt(0).toUpperCase() + loop.slice(1) },
        {
            label: 'AUTOPLAY',
            value: autoplay ? 'On' : 'Off',
            dot: autoplay ? '#23A55A' : '#80848E',
        },
        { label: 'FILTERS', value: getActiveFilters(player) },
        {
            label: 'IN QUEUE',
            value:
                queueLength > 0
                    ? `${queueLength} track${queueLength === 1 ? '' : 's'}`
                    : 'Nothing queued',
        },
        { label: 'UP NEXT', value: nextTrack || 'Nothing queued' },
    ]

    cells.forEach((cell, i) => {
        const x = PAD + (i % 4) * (cellW + gap)
        const y = i < 4 ? row1Y : row2Y
        drawCell(ctx, x, y, cellW, cellH, cell, accentLight)
    })

    return new AttachmentBuilder(await encodePNG(canvas), {
        name: 'nowplaying.png',
    })
}

function drawCell(ctx, x, y, w, h, cell, accentLight) {
    rr(ctx, x, y, w, h, 16)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.055)'
    ctx.fill()
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)'
    ctx.lineWidth = 1
    ctx.stroke()

    text(ctx, cell.label, x + 16, y + 20, 11, accentLight, F_MEDIUM)

    let valueX = x + 16
    let maxW = w - 32
    if (cell.dot) {
        ctx.beginPath()
        ctx.arc(x + 21, y + 37, 5, 0, Math.PI * 2)
        ctx.fillStyle = cell.dot
        ctx.fill()
        valueX += 16
        maxW -= 16
    }

    ctx.font = `17px ${F_MEDIUM}`
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'left'
    ctx.fillText(fitText(ctx, cell.value, maxW), valueX, y + 43)
}

/**
 * Inspect the player's filter manager and return a comma-separated list of
 * active filters, or 'None' if no filters are applied.
 */
function getActiveFilters(player) {
    try {
        if (!player || !player.filterManager || !player.filterManager.filters) {
            return 'None'
        }
        const filters = player.filterManager.filters
        const active = []

        if (filters.nightcore) active.push('Nightcore')
        if (filters.vaporwave) active.push('Vaporwave')
        if (filters.lowPass) active.push('Lowpass')
        if (filters.karaoke) active.push('Karaoke')
        if (filters.rotation) active.push('8D')
        if (filters.tremolo) active.push('Tremolo')
        if (filters.vibrato) active.push('Vibrato')

        // Numeric filter values live in filterManager.data (filters holds booleans).
        const { timescale, volume } = player.filterManager.data ?? {}
        if (timescale) {
            if (timescale.speed && timescale.speed !== 1)
                active.push(`Speed ${timescale.speed}x`)
            if (timescale.pitch && timescale.pitch !== 1)
                active.push(`Pitch ${timescale.pitch}x`)
            if (timescale.rate && timescale.rate !== 1)
                active.push(`Rate ${timescale.rate}x`)
        }

        if (volume && volume !== 1)
            active.push(`Boost ${Math.round(volume * 100)}%`)

        if (player.filterManager.equalizerBands?.length > 0) {
            active.push('Equalizer')
        }

        return active.length > 0 ? active.join(', ') : 'None'
    } catch {
        return 'None'
    }
}

/**
 * Return a quality/bitrate descriptor for the current track, using whatever
 * information is exposed by Lavalink (isStream, bitrate, source).
 */
function getQualityInfo(current) {
    const parts = []

    if (current?.info?.isStream) parts.push('Live Stream')
    if (current?.info?.bitrate) parts.push(`${current.info.bitrate} kbps`)

    if (!current?.info?.isStream && !current?.info?.bitrate) {
        const src = String(current?.info?.sourceName || '').toLowerCase()
        if (['spotify', 'deezer', 'apple', 'applemusic'].includes(src)) {
            parts.push('High Quality')
        } else if (['youtube', 'youtubemusic', 'youtube music'].includes(src)) {
            parts.push('Up to 320 kbps')
        } else if (src === 'soundcloud') {
            parts.push('Up to 256 kbps')
        } else if (src) {
            parts.push('Standard')
        }
    }

    return parts.length > 0 ? parts.join(' • ') : 'N/A'
}
