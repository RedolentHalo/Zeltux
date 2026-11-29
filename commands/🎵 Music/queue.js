const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js')
const { formatTime } = require('../../utils/utils')
const { replyAction, replyError, replyWarn } = require('../../utils/embeds')
const { requireDJOrSolo, sameVoiceError } = require('../../utils/musicAccess')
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
    cover,
    drawNote,
    drawArtwork,
    drawEq,
    drawBase,
    getSource,
    resolveRequester,
    encodePNG,
} = require('../../utils/canvasKit')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('queue')
        .setDescription('Manage the Queue')
        .addSubcommand((subcommand) =>
            subcommand
                .setName('view')
                .setDescription('View list of tracks in the queue')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('remove')
                .setDescription('Remove a song from the queue')
                .addIntegerOption((option) =>
                    option
                        .setName('song')
                        .setDescription(
                            'The position of the song you want to remove'
                        )
                        .setRequired(true)
                        .setMinValue(1)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand.setName('clear').setDescription('Clear the whole queue')
        ),
    async execute(interaction) {
        const subcommand = interaction.options.getSubcommand()
        const client = interaction.client
        const player = client.lavalink.players.get(interaction.guild.id)

        if (!player || !player.queue.current) {
            return replyError(interaction, 'Nothing is playing!')
        }

        if (subcommand === 'view') {
            // Downloading artwork can take longer than Discord's 3s limit
            await interaction.deferReply()
            try {
                const attachment = await buildQueueImage(
                    player,
                    interaction.guild
                )
                return interaction.editReply({ files: [attachment] })
            } catch (error) {
                console.error('[QUEUE VIEW]', error)
                return replyError(interaction, 'Could not render the queue.')
            }
        }

        // remove / clear change the shared queue: listeners only.
        const vcError = sameVoiceError(interaction, player)
        if (vcError) return replyError(interaction, vcError)
        if (!player.queue.tracks.length)
            return replyError(interaction, 'Queue is empty!')

        switch (subcommand) {
            case 'remove': {
                const removePos = interaction.options.getInteger('song')
                if (player.queue.tracks.length < removePos) {
                    return replyError(
                        interaction,
                        `The queue only has **${player.queue.tracks.length}** tracks.`
                    )
                }

                const removeTrack = player.queue.tracks[removePos - 1]
                // Anyone may remove their own request; other tracks need DJ (or solo).
                const requesterId =
                    removeTrack.userData?.requester?.id ??
                    removeTrack.requester?.id
                if (requesterId !== interaction.user.id) {
                    const gate = await requireDJOrSolo(interaction, player)
                    if (!gate.allowed)
                        return replyWarn(interaction, gate.reason)
                }
                await player.queue.remove(removePos - 1)

                return replyAction(interaction, {
                    color: 'music',
                    title: '🗑️ Removed from queue',
                    description: `**[${removeTrack.info.title}](${removeTrack.info.uri})**`,
                    thumbnailUrl: removeTrack.info.artworkUrl || undefined,
                    footerText: `${player.queue.tracks.length} tracks left`,
                    ephemeral: false,
                })
            }

            case 'clear': {
                const gate = await requireDJOrSolo(interaction, player)
                if (!gate.allowed) return replyWarn(interaction, gate.reason)

                const queueLength = player.queue.tracks.length
                await player.queue.splice(0, queueLength)

                return replyAction(interaction, {
                    color: 'music',
                    title: '🧹 Queue cleared',
                    description: `Removed **${queueLength}** tracks.`,
                    ephemeral: false,
                })
            }
        }
    },
}

// ─────────────────────────────────────────────
// QUEUE IMAGE
// ─────────────────────────────────────────────

const W = 934
const PAD = 34
const MAX_TRACKS = 15

const trackTime = (track) =>
    track?.info?.isStream ? 'LIVE' : formatTime(track?.info?.duration || 0)

/**
 * Render the current queue as a PNG: now-playing card with progress,
 * followed by up to 15 upcoming tracks with thumbnails.
 */
async function buildQueueImage(player, guild) {
    const current = player.queue.current
    const queueTracks = Array.isArray(player.queue.tracks)
        ? player.queue.tracks
        : []
    const shown = queueTracks.slice(0, MAX_TRACKS)
    const remaining = Math.max(0, queueTracks.length - MAX_TRACKS)
    const isEmpty = queueTracks.length === 0

    // Load every image in parallel (null on failure)
    const [currentArt, ...thumbs] = await Promise.all([
        loadImg(current.info.artworkUrl),
        ...shown.map((t) => loadImg(t.info.artworkUrl, 4000)),
    ])

    const accent = getAccent(currentArt)
    const accentLight = mixHex(accent, 0.4)

    // ── Layout ──
    const HEADER_H = 112
    const NP_H = 168
    const GAP = 24
    const LIST_HEADER_H = 46
    const ROW_H = 66
    const OVERFLOW_H = remaining > 0 ? 48 : 0
    const EMPTY_H = 120
    const FOOTER_H = 64

    const listH = isEmpty ? EMPTY_H : shown.length * ROW_H + OVERFLOW_H
    const H = HEADER_H + NP_H + GAP + LIST_HEADER_H + listH + FOOTER_H

    const canvas = createCanvas(W * SCALE, H * SCALE)
    const ctx = canvas.getContext('2d')
    ctx.scale(SCALE, SCALE)

    drawBase(ctx, W, H, { accent })

    // ─────────────────────────────────────
    // HEADER
    // ─────────────────────────────────────
    ctx.font = `36px ${F_NUMBER}`
    const titleW = ctx.measureText('MUSIC QUEUE').width
    const titleGrad = ctx.createLinearGradient(PAD, 0, PAD + titleW, 0)
    titleGrad.addColorStop(0, '#ffffff')
    titleGrad.addColorStop(1, accentLight)
    ctx.fillStyle = titleGrad
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText('MUSIC QUEUE', PAD, 66)

    const totalTracks = queueTracks.length + 1
    const totalDuration = [current, ...queueTracks].reduce(
        (acc, t) => acc + (t.info.isStream ? 0 : t.info.duration || 0),
        0
    )
    text(
        ctx,
        `${totalTracks} track${totalTracks === 1 ? '' : 's'}  ·  ${formatTime(totalDuration)} total`,
        PAD,
        94,
        15,
        'rgba(255, 255, 255, 0.55)',
        F_MEDIUM
    )

    // Loop pill
    const loop = String(player.repeatMode || 'off')
    const loopLabel = `LOOP: ${loop.toUpperCase()}`
    ctx.font = `13px ${F_NUMBER}`
    const pillW = ctx.measureText(loopLabel).width + 44
    const pillH = 36
    const pillX = W - PAD - pillW
    const pillY = 36
    rr(ctx, pillX, pillY, pillW, pillH, pillH / 2)
    ctx.fillStyle = hexToRgba(accent, 0.16)
    ctx.fill()
    ctx.strokeStyle = hexToRgba(accent, 0.5)
    ctx.lineWidth = 1
    ctx.stroke()
    text(
        ctx,
        loopLabel,
        pillX + pillW / 2,
        pillY + 23,
        13,
        accentLight,
        F_NUMBER,
        'center'
    )

    // ─────────────────────────────────────
    // NOW PLAYING CARD
    // ─────────────────────────────────────
    const npX = PAD
    const npY = HEADER_H
    const npW = W - PAD * 2

    rr(ctx, npX, npY, npW, NP_H, 24)
    const npFill = ctx.createLinearGradient(npX, 0, npX + npW, 0)
    npFill.addColorStop(0, hexToRgba(accent, 0.22))
    npFill.addColorStop(1, hexToRgba(accent, 0.05))
    ctx.fillStyle = npFill
    ctx.fill()
    rr(ctx, npX + 0.5, npY + 0.5, npW - 1, NP_H - 1, 24)
    ctx.strokeStyle = hexToRgba(accent, 0.4)
    ctx.lineWidth = 1
    ctx.stroke()

    const artSize = 124
    drawArtwork(ctx, currentArt, npX + 22, npY + 22, artSize, 18, accent)

    const tx = npX + 22 + artSize + 26
    const rightEdge = npX + npW - 26

    drawEq(ctx, tx, npY + 44, accentLight, !player.paused)
    text(ctx, 'NOW PLAYING', tx + 36, npY + 41, 13, accentLight, F_NUMBER)

    // Right: duration + source
    const source = getSource(current.info.sourceName)
    text(
        ctx,
        trackTime(current),
        rightEdge,
        npY + 44,
        24,
        '#ffffff',
        F_NUMBER,
        'right'
    )

    ctx.font = `13px ${F_MEDIUM}`
    const srcW = ctx.measureText(source.label).width
    text(
        ctx,
        source.label,
        rightEdge,
        npY + 72,
        13,
        'rgba(255, 255, 255, 0.65)',
        F_MEDIUM,
        'right'
    )
    ctx.beginPath()
    ctx.arc(rightEdge - srcW - 12, npY + 67.5, 4.5, 0, Math.PI * 2)
    ctx.fillStyle = source.color
    ctx.fill()

    // Title / artist / requester
    const textMaxW = rightEdge - tx - 130
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'left'
    const npTitle = fitFont(
        ctx,
        current.info.title || 'Unknown Track',
        textMaxW + 100,
        28,
        20,
        F_MEDIUM
    )
    ctx.fillText(npTitle, tx, npY + 84)

    ctx.font = `17px ${F_REGULAR}`
    ctx.fillStyle = 'rgba(255, 255, 255, 0.72)'
    ctx.fillText(
        fitText(ctx, current.info.author || 'Unknown Artist', textMaxW + 100),
        tx,
        npY + 110
    )

    ctx.font = `13px ${F_REGULAR}`
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)'
    ctx.fillText(
        fitText(
            ctx,
            `Requested by ${resolveRequester(current.userData?.requester, guild)}`,
            textMaxW + 100
        ),
        tx,
        npY + 130
    )

    // Progress bar
    const barY = npY + NP_H - 32
    const barW = rightEdge - tx
    const barH = 6
    const ratio = current.info.isStream
        ? 1
        : current.info.duration > 0
          ? Math.min(
                Math.max((player.position || 0) / current.info.duration, 0),
                1
            )
          : 0

    rr(ctx, tx, barY, barW, barH, 3)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.12)'
    ctx.fill()

    const fillW = Math.max(barH, ratio * barW)
    const pg = ctx.createLinearGradient(tx, 0, tx + fillW, 0)
    pg.addColorStop(0, accent)
    pg.addColorStop(1, accentLight)
    ctx.save()
    ctx.shadowColor = hexToRgba(accent, 0.7)
    ctx.shadowBlur = 10
    rr(ctx, tx, barY, fillW, barH, 3)
    ctx.fillStyle = pg
    ctx.fill()
    ctx.restore()

    // ─────────────────────────────────────
    // "NEXT UP" HEADER
    // ─────────────────────────────────────
    let y = HEADER_H + NP_H + GAP

    text(ctx, 'NEXT UP', PAD + 4, y + 26, 14, accentLight, F_NUMBER)

    ctx.font = `14px ${F_NUMBER}`
    const labelW = ctx.measureText('NEXT UP').width
    const sepGrad = ctx.createLinearGradient(
        PAD + labelW + 24,
        0,
        W - PAD - 110,
        0
    )
    sepGrad.addColorStop(0, 'rgba(255, 255, 255, 0.18)')
    sepGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = sepGrad
    ctx.fillRect(
        PAD + labelW + 24,
        y + 21,
        W - PAD - 110 - (PAD + labelW + 24),
        1
    )

    text(
        ctx,
        `${queueTracks.length} waiting`,
        W - PAD - 4,
        y + 26,
        13,
        'rgba(255, 255, 255, 0.5)',
        F_MEDIUM,
        'right'
    )

    y += LIST_HEADER_H

    // ─────────────────────────────────────
    // ROWS
    // ─────────────────────────────────────
    if (isEmpty) {
        const ex = PAD
        const ew = W - PAD * 2
        rr(ctx, ex, y, ew, EMPTY_H - 14, 22)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
        ctx.fill()
        ctx.setLineDash([8, 8])
        rr(ctx, ex + 0.5, y + 0.5, ew - 1, EMPTY_H - 15, 22)
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
        ctx.lineWidth = 1.5
        ctx.stroke()
        ctx.setLineDash([])

        drawNote(ctx, W / 2, y + 32, 38, 'rgba(255, 255, 255, 0.35)')
        text(
            ctx,
            'Queue is empty',
            W / 2,
            y + 74,
            16,
            'rgba(255, 255, 255, 0.75)',
            F_MEDIUM,
            'center'
        )
        text(
            ctx,
            'Add more songs to keep the music going',
            W / 2,
            y + 94,
            12,
            'rgba(255, 255, 255, 0.4)',
            F_REGULAR,
            'center'
        )
        y += EMPTY_H
    } else {
        shown.forEach((track, i) => {
            const cardX = PAD
            const cardY = y + i * ROW_H + 3
            const cardW = W - PAD * 2
            const cardH = ROW_H - 8
            const cy = cardY + cardH / 2

            rr(ctx, cardX, cardY, cardW, cardH, 18)
            ctx.fillStyle = 'rgba(255, 255, 255, 0.045)'
            ctx.fill()
            rr(ctx, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 18)
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)'
            ctx.lineWidth = 1
            ctx.stroke()

            // Position badge
            ctx.beginPath()
            ctx.arc(cardX + 32, cy, 15, 0, Math.PI * 2)
            ctx.fillStyle = hexToRgba(accent, 0.2)
            ctx.fill()
            text(
                ctx,
                `${i + 1}`,
                cardX + 32,
                cy + 5.5,
                14,
                accentLight,
                F_NUMBER,
                'center'
            )

            // Thumbnail
            const thumbSize = 42
            const thumbX = cardX + 62
            const thumbY = cy - thumbSize / 2
            if (thumbs[i]) {
                cover(ctx, thumbs[i], thumbX, thumbY, thumbSize, thumbSize, 10)
            } else {
                rr(ctx, thumbX, thumbY, thumbSize, thumbSize, 10)
                ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
                ctx.fill()
                drawNote(
                    ctx,
                    thumbX + thumbSize / 2,
                    thumbY + thumbSize / 2,
                    22,
                    'rgba(255, 255, 255, 0.4)'
                )
            }

            // Title / artist
            const nameX = thumbX + thumbSize + 16
            const nameMaxW = cardX + cardW - 140 - nameX
            ctx.textAlign = 'left'
            ctx.font = `16px ${F_MEDIUM}`
            ctx.fillStyle = '#ffffff'
            ctx.fillText(
                fitText(ctx, track.info.title || 'Unknown Track', nameMaxW),
                nameX,
                cy - 3
            )
            ctx.font = `12px ${F_REGULAR}`
            ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
            ctx.fillText(
                fitText(ctx, track.info.author || 'Unknown Artist', nameMaxW),
                nameX,
                cy + 16
            )

            // Duration + source
            const re = cardX + cardW - 20
            text(
                ctx,
                trackTime(track),
                re,
                cy - 2,
                15,
                '#ffffff',
                F_MEDIUM,
                'right'
            )

            const s = getSource(track.info.sourceName)
            ctx.font = `12px ${F_REGULAR}`
            const sw = ctx.measureText(s.label).width
            text(
                ctx,
                s.label,
                re,
                cy + 16,
                12,
                'rgba(255, 255, 255, 0.5)',
                F_REGULAR,
                'right'
            )
            ctx.beginPath()
            ctx.arc(re - sw - 10, cy + 12, 3.5, 0, Math.PI * 2)
            ctx.fillStyle = s.color
            ctx.fill()
        })

        y += shown.length * ROW_H

        if (remaining > 0) {
            const label = `+ ${remaining} more track${remaining === 1 ? '' : 's'}`
            ctx.font = `13px ${F_MEDIUM}`
            const w = ctx.measureText(label).width + 40
            rr(ctx, W / 2 - w / 2, y + 8, w, 32, 16)
            ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
            ctx.fill()
            text(
                ctx,
                label,
                W / 2,
                y + 29,
                13,
                'rgba(255, 255, 255, 0.65)',
                F_MEDIUM,
                'center'
            )
            y += OVERFLOW_H
        }
    }

    // ─────────────────────────────────────
    // FOOTER
    // ─────────────────────────────────────
    const footGrad = ctx.createLinearGradient(PAD, 0, W - PAD, 0)
    footGrad.addColorStop(0, 'rgba(255, 255, 255, 0)')
    footGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.14)')
    footGrad.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = footGrad
    ctx.fillRect(PAD, H - FOOTER_H + 12, W - PAD * 2, 1)

    text(
        ctx,
        `TOTAL: ${totalTracks} TRACK${totalTracks === 1 ? '' : 'S'}   •   DURATION: ${formatTime(totalDuration)}`,
        W / 2,
        H - 24,
        12,
        'rgba(255, 255, 255, 0.4)',
        F_MEDIUM,
        'center'
    )

    return new AttachmentBuilder(await encodePNG(canvas), {
        name: 'queue.png',
    })
}
