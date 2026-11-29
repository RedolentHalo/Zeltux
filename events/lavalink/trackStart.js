const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    AttachmentBuilder,
    TextDisplayBuilder,
    SeparatorBuilder,
} = require('discord.js')

const { formatTime } = require('../../utils/utils')
const {
    buildContainer,
    replyError,
    replyWarn,
    replyInfo,
} = require('../../utils/embeds')
const {
    attemptSkip,
    requireDJOrSolo,
    sameVoiceError,
} = require('../../utils/musicAccess')
const {
    fetchLyrics,
    parseSyncedLyrics,
    parsePlainLyrics,
    findActiveLine,
    formatLyricsBlock,
    formatPlainLyricsBlock,
} = require('../../utils/lyrics')

const {
    SCALE,
    F_REGULAR,
    F_MEDIUM,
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
    drawBase,
    resolveRequester,
    encodePNG,
} = require('../../utils/canvasKit')

const W = 860
const H = 180
const PAD = 24

module.exports = {
    name: 'trackStart',

    async execute(client, player, track) {
        // Generation token: a later trackStart (next track, or the same track
        // on loop) makes every timer/collector of this one stale.
        const gen = (player.nowPlayingGen ?? 0) + 1
        player.nowPlayingGen = gen
        const isStale = () =>
            player.nowPlayingGen !== gen ||
            client.lavalink.players.get(player.guildId) !== player ||
            !player.queue.current

        try {
            player.collector?.stop('newTrack')

            const channel = await client.channels
                .fetch(player.textChannelId)
                .catch(() => null)

            if (!channel) {
                console.warn(
                    `[trackStart] Channel ${player.textChannelId} not found.`
                )
                return
            }

            const info = track.info || {}
            const duration = info.duration ?? track.duration ?? 0
            const isAutoplay =
                track.pluginInfo?.clientData?.fromAutoplay === true

            const requester = isAutoplay
                ? 'Autoplay'
                : await getRequesterName(
                      track.userData?.requester ?? track.requester,
                      client,
                      player.guildId
                  )

            // Artwork is cached by canvasKit — fetched once per track URL.
            const artwork = await loadImg(info.artworkUrl)

            const accent = getAccent(artwork)
            const accentLight = mixHex(accent, 0.4)

            // ── Lyrics (shown as text inside the now-playing container) ──
            // Fetched once per track. Synced lyrics get a lightweight updater
            // below that refreshes the active line as the song progresses.
            // Plain-text lyrics are shown statically.
            const lyricsResult = await fetchLyrics(player, track)
            const lyricsTimed = parseSyncedLyrics(lyricsResult)
            const lyricsPlain = !lyricsTimed
                ? parsePlainLyrics(lyricsResult)
                : null

            let currentLyricsBlock = null
            let lastLyricIdx = -2

            if (lyricsTimed && lyricsTimed.length > 1) {
                currentLyricsBlock = formatLyricsBlock(
                    lyricsTimed,
                    player.position || 0
                )
                lastLyricIdx = findActiveLine(lyricsTimed, player.position || 0)
            } else if (lyricsPlain && lyricsPlain.length) {
                currentLyricsBlock = formatPlainLyricsBlock(lyricsPlain)
            }

            // Generate banner using cached artwork
            const buildBanner = () =>
                buildTrackBanner({
                    track,
                    artwork,
                    accent,
                    accentLight,
                    requester,
                    duration,
                    position: player.position || 0,
                    queueLength: player.queue.tracks?.length || 0,
                })

            const [firstRow, secondRow] = createControlButtons()

            // Build compact Components V2 container (+ control rows)
            const buildNowPlaying = (footerOverride = null) => {
                const footerText =
                    footerOverride ??
                    `🔊 Vol: ${player.volume}%  •  🔁 Loop: ${player.repeatMode}`

                const { containers, flags } = buildContainer({
                    color: isAutoplay ? 'warn' : 'music',
                    title: '🎵 Now Playing',
                    // All track information is in the banner.
                    footerText,
                })

                containers[0].addMediaGalleryComponents(
                    new MediaGalleryBuilder().addItems(
                        new MediaGalleryItemBuilder().setURL(
                            'attachment://track-banner.png'
                        )
                    )
                )

                // Lyrics as text below the banner (synced or plain)
                if (currentLyricsBlock) {
                    containers[0].addSeparatorComponents(new SeparatorBuilder())
                    containers[0].addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            currentLyricsBlock.slice(0, 3900)
                        )
                    )
                }

                containers[0].addActionRowComponents(firstRow, secondRow)
                return { components: containers, flags }
            }

            const banner = await buildBanner()
            // Track already changed while we were loading — don't post a stale card.
            if (isStale()) return

            const controlMessage = await channel
                .send({ ...buildNowPlaying(), files: [banner] })
                .catch((err) => {
                    console.error(
                        '[trackStart] Failed to send message:',
                        err.message
                    )
                    return null
                })

            if (!controlMessage) return
            if (isStale()) {
                controlMessage.delete().catch(() => {})
                return
            }

            // Store message for trackEnd
            if (player.queue.current) {
                player.queue.current.userData =
                    player.queue.current.userData || {}
                player.queue.current.userData.nowPlayingMessage = controlMessage
            }

            // One edit at a time: a tick is skipped while a render/edit is in flight.
            let updating = false
            const collector = controlMessage.createMessageComponentCollector({})
            player.collector = collector

            // Progress updater — redraws the banner every 15 seconds.
            const progressInterval = setInterval(async () => {
                if (isStale()) return collector.stop('stale')
                if (player.paused || updating) return

                updating = true
                try {
                    const updatedBanner = await buildBanner()
                    if (isStale()) return
                    await controlMessage.edit({
                        ...buildNowPlaying(),
                        files: [updatedBanner],
                        attachments: [],
                    })
                } catch (err) {
                    console.error(
                        '[trackStart] Banner update failed:',
                        err.message
                    )
                } finally {
                    updating = false
                }
            }, 15000)

            // Lyrics live updater — only for synced lyrics. Edits ONLY the
            // components (no banner redraw) when the active line changes.
            let lyricsInterval = null
            if (lyricsTimed && lyricsTimed.length > 1) {
                lyricsInterval = setInterval(async () => {
                    if (isStale()) return collector.stop('stale')
                    if (player.paused || updating) return

                    const pos = player.position || 0
                    const idx = findActiveLine(lyricsTimed, pos)
                    if (idx === lastLyricIdx) return
                    lastLyricIdx = idx

                    const block = formatLyricsBlock(lyricsTimed, pos)
                    if (block === currentLyricsBlock) return
                    currentLyricsBlock = block

                    updating = true
                    try {
                        await controlMessage.edit(buildNowPlaying())
                    } catch (err) {
                        console.error(
                            '[trackStart] Lyrics update failed:',
                            err.message
                        )
                    } finally {
                        updating = false
                    }
                }, 750)
            }

            collector.on('collect', async (interaction) => {
                const deny = (text) =>
                    replyError(interaction, text).catch(() => {})
                try {
                    if (isStale()) return deny('This track has already ended.')

                    // Controls are for listeners in the bot's voice channel only.
                    const vcError = sameVoiceError(interaction, player)
                    if (vcError) return deny(vcError)

                    if (DJ_ACTIONS.has(interaction.customId)) {
                        const gate = await requireDJOrSolo(interaction, player)
                        if (!gate.allowed)
                            return replyWarn(interaction, gate.reason).catch(
                                () => {}
                            )
                    }

                    let footerText = ''

                    switch (interaction.customId) {
                        case 'previous': {
                            const previous = player.queue.previous?.[0]
                            if (!previous)
                                return deny('No previous track found.')
                            await player.queue.shiftPrevious()
                            // Play the previous track now; the current one comes right after.
                            await player.queue.add(
                                [previous, player.queue.current].filter(
                                    Boolean
                                ),
                                0
                            )
                            await player.skip(0, false)
                            break
                        }

                        case 'playpause': {
                            if (!player.paused) {
                                await player.pause()
                                footerText = '⏸️ Paused'
                            } else {
                                await player.resume()
                                footerText = '▶️ Resumed'
                            }
                            break
                        }

                        case 'skip': {
                            // DJ / solo skip instantly, everyone else votes.
                            const result = await attemptSkip(
                                interaction,
                                player
                            )
                            if (!result.skipped) {
                                return replyInfo(
                                    interaction,
                                    result.reply ?? '🗳️ Vote counted.'
                                ).catch(() => {})
                            }
                            break
                        }

                        case 'loop': {
                            const loopModes = ['off', 'track', 'queue']
                            const next =
                                loopModes[
                                    (loopModes.indexOf(player.repeatMode) + 1) %
                                        loopModes.length
                                ]
                            await player.setRepeatMode(next)
                            footerText = `🔁 Loop: ${next}`
                            break
                        }

                        case 'stop': {
                            await player.stopPlaying()
                            collector.stop('stopped')
                            break
                        }

                        case 'seekforward':
                        case 'seekback': {
                            if (info.isStream || !info.isSeekable)
                                return deny("This track can't be seeked.")
                            const target =
                                player.position +
                                (interaction.customId === 'seekforward'
                                    ? 10000
                                    : -10000)
                            if (target > duration)
                                return deny(
                                    "Can't seek beyond the end of the track."
                                )
                            await player.seek(Math.max(0, target))
                            break
                        }

                        case 'shuffle': {
                            if (!player.queue.tracks.length)
                                return deny('Queue is empty!')
                            await player.queue.shuffle()
                            footerText = '🔀 Shuffled'
                            break
                        }

                        case 'volup':
                        case 'voldown': {
                            const delta =
                                interaction.customId === 'volup' ? 10 : -10
                            const volume = Math.max(
                                0,
                                Math.min(100, player.volume + delta)
                            )
                            if (volume === player.volume) {
                                return deny(`Volume is already at ${volume}%.`)
                            }
                            await player.setVolume(volume)
                            footerText = `${delta > 0 ? '🔊' : '🔉'} Volume: ${volume}%`
                            break
                        }
                    }

                    if (!interaction.replied && !interaction.deferred) {
                        await interaction.deferUpdate().catch(() => {})
                    }

                    // Footer-only changes do not regenerate the image.
                    if (footerText && !isStale() && !updating) {
                        await controlMessage
                            .edit(
                                buildNowPlaying(
                                    `${footerText}  •  Vol: ${player.volume}%  •  Loop: ${player.repeatMode}`
                                )
                            )
                            .catch(() => {})
                    }
                } catch (error) {
                    console.error('[trackStart] Music control error:', error)
                    if (!interaction.replied && !interaction.deferred) {
                        await deny(
                            'There was an error processing that control.'
                        )
                    }
                }
            })

            collector.on('end', () => {
                clearInterval(progressInterval)
                if (lyricsInterval) clearInterval(lyricsInterval)
                if (player.collector === collector) player.collector = null
                controlMessage.delete().catch(() => {})
            })
        } catch (error) {
            console.error('[trackStart] Fatal error:', error)
        }
    },
}

// Buttons that change the session for everyone: DJ-only when others listen.
const DJ_ACTIONS = new Set([
    'previous',
    'stop',
    'shuffle',
    'volup',
    'voldown',
    'seekforward',
    'seekback',
])

// ─────────────────────────────────────────
// REQUESTER RESOLUTION
// ─────────────────────────────────────────

async function getRequesterName(requester, client, guildId) {
    if (!requester) return 'Unknown'

    const guild = client.guilds.cache.get(guildId)

    // Try the existing canvasKit resolver first
    try {
        const resolved = resolveRequester(requester, guild)

        if (
            resolved &&
            !/^<@!?\d+>$/.test(String(resolved)) &&
            !/^\d{17,20}$/.test(String(resolved))
        ) {
            return String(resolved).replace(/[@*_`~]/g, '')
        }
    } catch {}

    // Extract ID from mention, object or string
    const raw = String(
        typeof requester === 'object'
            ? (requester.id ?? requester.username ?? '')
            : requester
    )

    const match = raw.match(/\d{17,20}/)

    if (match) {
        try {
            const user = await client.users.fetch(match[0])

            return user.globalName || user.username || 'Unknown'
        } catch {
            return 'Unknown'
        }
    }

    return raw.replace(/^@/, '').replace(/[@*_`~]/g, '') || 'Unknown'
}

// ─────────────────────────────────────────
// CANVAS BANNER
// ─────────────────────────────────────────

async function buildTrackBanner({
    track,
    artwork,
    accent,
    accentLight,
    requester,
    duration,
    position,
    queueLength,
}) {
    const canvas = createCanvas(W * SCALE, H * SCALE)

    const ctx = canvas.getContext('2d')
    ctx.scale(SCALE, SCALE)

    const info = track.info || {}

    // Background
    drawBase(ctx, W, H, {
        accent,
        blurImg: artwork,
    })

    // Artwork
    const artSize = 132

    drawArtwork(ctx, artwork, PAD, 24, artSize, 20, accent)

    // Right column
    const RX = PAD + artSize + 25
    const RW = W - RX - PAD

    // Label
    text(ctx, 'NOW PLAYING', RX, 40, 11, accentLight, F_MEDIUM)

    // Track title
    const title = fitFont(
        ctx,
        info.title || 'Unknown Track',
        RW,
        26,
        17,
        F_MEDIUM
    )

    ctx.fillStyle = '#FFFFFF'
    ctx.textAlign = 'left'
    ctx.fillText(title, RX, 69)

    // Artist
    ctx.font = `15px ${F_REGULAR}`
    ctx.fillStyle = 'rgba(255,255,255,0.78)'

    ctx.fillText(fitText(ctx, info.author || 'Unknown Artist', RW), RX, 94)

    // Requester and queue
    ctx.font = `12px ${F_REGULAR}`
    ctx.fillStyle = 'rgba(255,255,255,0.55)'

    const metadata = `Requested by ${requester}  •  ${queueLength} tracks in queue`

    ctx.fillText(fitText(ctx, metadata, RW), RX, 117)

    // Progress bar
    const barY = 137
    const barH = 7

    rr(ctx, RX, barY, RW, barH, 4)

    ctx.fillStyle = 'rgba(255,255,255,0.15)'
    ctx.fill()

    const isStream = !!info.isStream

    const ratio = isStream
        ? 1
        : duration > 0
          ? Math.min(Math.max(position / duration, 0), 1)
          : 0

    const fillW = Math.max(ratio > 0 ? 7 : 0, ratio * RW)

    if (fillW > 0) {
        const gradient = ctx.createLinearGradient(RX, 0, RX + fillW, 0)

        gradient.addColorStop(0, accent)
        gradient.addColorStop(1, accentLight)

        ctx.save()

        ctx.shadowColor = hexToRgba(accent, 0.55)
        ctx.shadowBlur = 8

        rr(ctx, RX, barY, fillW, barH, 4)

        ctx.fillStyle = gradient
        ctx.fill()

        ctx.restore()

        // Progress knob
        if (!isStream) {
            ctx.beginPath()

            ctx.arc(RX + fillW, barY + barH / 2, 5, 0, Math.PI * 2)

            ctx.fillStyle = '#FFFFFF'
            ctx.fill()
        }
    }

    // Timestamps
    if (isStream) {
        text(ctx, 'LIVE', RX, 165, 12, '#FF6B6F', F_MEDIUM)
    } else {
        text(ctx, formatTime(position), RX, 165, 12, '#FFFFFF', F_MEDIUM)

        text(
            ctx,
            formatTime(duration),
            RX + RW,
            165,
            12,
            'rgba(255,255,255,0.55)',
            F_MEDIUM,
            'right'
        )
    }

    return new AttachmentBuilder(await encodePNG(canvas), {
        name: 'track-banner.png',
    })
}

// ─────────────────────────────────────────
// PLAYBACK BUTTONS
// ─────────────────────────────────────────

function createControlButtons() {
    return [
        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('previous')
                .setLabel('⏮️')
                .setStyle(ButtonStyle.Secondary),

            new ButtonBuilder()
                .setCustomId('seekback')
                .setLabel('⏪ 10s')
                .setStyle(ButtonStyle.Secondary),

            new ButtonBuilder()
                .setCustomId('playpause')
                .setLabel('⏯️')
                .setStyle(ButtonStyle.Primary),

            new ButtonBuilder()
                .setCustomId('seekforward')
                .setLabel('10s ⏩')
                .setStyle(ButtonStyle.Secondary),

            new ButtonBuilder()
                .setCustomId('skip')
                .setLabel('⏭️')
                .setStyle(ButtonStyle.Secondary)
        ),

        new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('voldown')
                .setLabel('-10 🔉')
                .setStyle(ButtonStyle.Secondary),

            new ButtonBuilder()
                .setCustomId('loop')
                .setLabel('🔄')
                .setStyle(ButtonStyle.Secondary),

            new ButtonBuilder()
                .setCustomId('stop')
                .setLabel('⏹️')
                .setStyle(ButtonStyle.Danger),

            new ButtonBuilder()
                .setCustomId('shuffle')
                .setLabel('🔀')
                .setStyle(ButtonStyle.Secondary),

            new ButtonBuilder()
                .setCustomId('volup')
                .setLabel('🔊 +10')
                .setStyle(ButtonStyle.Secondary)
        ),
    ]
}
