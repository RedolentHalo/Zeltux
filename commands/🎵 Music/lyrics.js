const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} = require('discord.js')

const { buildContainer, replyError } = require('../../utils/embeds')
const {
    fetchLyrics,
    parseSyncedLyrics,
    parsePlainLyrics,
    findActiveLine,
    formatTime,
    formatLyricsBlock,
    escapeMd,
} = require('../../utils/lyrics')

// ─────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────
// The /lyrics command is the dedicated lyrics viewer, so it shows a MUCH
// bigger window than the trackStart now-playing embed (which uses context=1
// / maxLines=6). No canvas / image is generated — lyrics are rendered as
// plain markdown text inside a Components V2 container.

const SYNCED_CONTEXT = 5 // lines above + below the active line (11 total)
const PLAIN_PAGE_LINES = 20 // lines per page for unsynced lyrics
const LIVE_TICK_MS = 500 // how often playback position is polled
const PAGINATION_TIMEOUT = 300000 // 5 min

// ─────────────────────────────────────────────
// SLASH COMMAND
// ─────────────────────────────────────────────

module.exports = {
    data: new SlashCommandBuilder()
        .setName('lyrics')
        .setDescription('Display lyrics for the currently playing song'),

    async execute(interaction) {
        await interaction.deferReply()

        try {
            const player = interaction.client.lavalink?.players?.get(
                interaction.guildId
            )

            if (!player) {
                return replyError(
                    interaction,
                    'There is no active music player in this server.'
                )
            }

            const track = player.queue.current

            if (!track) {
                return replyError(
                    interaction,
                    'There is no song currently playing.'
                )
            }

            // lavalink-client v2: getLyrics(track, skipTrackSource)
            // The track source is included first — it is the provider most
            // likely to return timestamped (synced) lyrics for live mode.
            const lyricsResult = await fetchLyrics(player, track)

            const meta = {
                title: track?.info?.title || 'Unknown Track',
                author: track?.info?.author || 'Unknown Artist',
                duration: track?.info?.duration ?? track?.duration ?? 0,
                source: lyricsResult?.sourceName || 'unknown',
            }

            // ── Try live-synced lyrics first ──
            const timed = parseSyncedLyrics(lyricsResult)

            if (timed && timed.length > 1) {
                return startLiveLyrics(interaction, player, track, timed, meta)
            }

            // ── Fallback: static paginated plain-text lyrics ──
            const lines = parsePlainLyrics(lyricsResult)

            if (!lines.length) {
                return replyError(
                    interaction,
                    'No lyrics could be found for this song.'
                )
            }

            return startStaticLyrics(interaction, lines, meta)
        } catch (error) {
            console.error('[LYRICS COMMAND]', error)

            await replyError(
                interaction,
                'Something went wrong while fetching or displaying lyrics.'
            ).catch(() => {})
        }
    },
}

// ─────────────────────────────────────────────
// LIVE LYRICS (synced) — text-only, live-updating
// ─────────────────────────────────────────────
// Shows a window of SYNCED_CONTEXT lines above and below the active line
// (11 lines total — nearly 4× what the trackStart embed shows). The active
// line is bold with a ♪ marker; surrounding lines use Discord small-text (`-#`).
// A lightweight ticker polls player.position and edits the message only when
// the active line actually changes.

async function startLiveLyrics(interaction, player, track, timed, meta) {
    const { title, author, duration, source } = meta
    const startTrackId = track?.encoded || track?.info?.identifier || null

    const getPosition = () => {
        const pos =
            typeof player.position === 'number' && player.position >= 0
                ? player.position
                : 0
        return pos
    }

    function buildLiveContainer(positionMs) {
        const activeIdx = findActiveLine(timed, positionMs)
        const block = formatLyricsBlock(timed, positionMs, {
            context: SYNCED_CONTEXT,
            heading: false,
        })

        const progress =
            activeIdx >= 0
                ? `Line ${activeIdx + 1} of ${timed.length}`
                : `Starting…`

        const { containers, flags } = buildContainer({
            color: 'music',
            title: `🎵 ${title}`,
            description: `**${escapeMd(author)}**\n\n${block || '*No lyrics available.*'}`,
            footerText: `🎙️ Live · ${formatTime(positionMs)} / ${duration ? formatTime(duration) : 'LIVE'} · ${progress} · ${source}`,
            client: interaction.client,
        })

        return { containers, flags, activeIdx }
    }

    let message = null
    let shownIdx = null
    let stopped = false
    let ticker = null
    let editFailures = 0
    let retryAfter = 0
    let leakGuard = null

    function stop(reason) {
        if (stopped) return
        stopped = true
        if (ticker) clearInterval(ticker)
        clearTimeout(leakGuard)

        // V2 message: no `content` allowed, so swap in a small ended container.
        const { containers, flags } = buildContainer({
            color: 'neutral',
            title: `🎵 ${title}`,
            description: `🎙️ Live lyrics ended (${reason}).`,
        })
        ;(message
            ? message.edit({ components: containers, flags })
            : interaction.editReply({ components: containers, flags })
        ).catch(() => {})
    }

    // ── First render ──
    const initial = buildLiveContainer(getPosition())

    try {
        message = await interaction.editReply({
            components: initial.containers,
            flags: initial.flags,
        })
    } catch (err) {
        console.error('[LIVE LYRICS]', err?.message)
        return
    }

    shownIdx = initial.activeIdx

    // ── Playback ticker — cheap text-only checks, edits only on line change ──
    ticker = setInterval(async () => {
        if (stopped) return

        try {
            const livePlayer = interaction.client.lavalink?.players?.get(
                interaction.guildId
            )
            if (livePlayer !== player) {
                stop('player destroyed')
                return
            }

            const current = player.queue?.current
            const currentId =
                current?.encoded || current?.info?.identifier || null
            if (!current || currentId !== startTrackId) {
                stop('song ended')
                return
            }

            if (!player.playing && !player.paused) {
                stop('player stopped')
                return
            }

            if (player.paused) return // position frozen — nothing to do

            const positionMs = getPosition()

            if (duration && positionMs > duration + 5000) {
                stop('song ended')
                return
            }

            const idx = findActiveLine(timed, positionMs)
            if (idx === shownIdx) return

            if (Date.now() < retryAfter) return

            const { containers, flags } = buildLiveContainer(positionMs)

            try {
                await message.edit({ components: containers, flags })
                shownIdx = idx
                editFailures = 0
            } catch {
                editFailures += 1
                if (editFailures >= 3) {
                    stop('message unavailable')
                    return
                }
                retryAfter = Date.now() + 3000
            }
        } catch (err) {
            console.error('[LIVE LYRICS]', err?.message)
            stop('error')
        }
    }, LIVE_TICK_MS)

    // absolute leak guard
    leakGuard = setTimeout(() => stop('finished'), 6 * 60 * 60 * 1000)
    leakGuard.unref?.()
}

// ─────────────────────────────────────────────
// STATIC LYRICS (plain text) — paginated
// ─────────────────────────────────────────────
// Shows PLAIN_PAGE_LINES lines per page with Previous / Next buttons.
// No image — just text in a Components V2 container.

async function startStaticLyrics(interaction, lines, meta) {
    const { title, author, source } = meta
    const totalPages = Math.max(1, Math.ceil(lines.length / PLAIN_PAGE_LINES))
    let currentPage = 0

    function buildPage(page) {
        const start = page * PLAIN_PAGE_LINES
        const slice = lines.slice(start, start + PLAIN_PAGE_LINES)
        const description = slice.map(escapeMd).join('\n')

        const { containers, flags } = buildContainer({
            color: 'music',
            title: `🎵 ${title}`,
            description: `**${escapeMd(author)}**\n\n${description}`,
            footerText: `📄 Page ${page + 1}/${totalPages} · ${source}`,
            client: interaction.client,
        })

        return { containers, flags }
    }

    function createButtons(page) {
        return new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('lyrics_previous')
                .setLabel('◀️ Previous')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(page === 0),

            new ButtonBuilder()
                .setCustomId('lyrics_next')
                .setLabel('▶️ Next')
                .setStyle(ButtonStyle.Primary)
                .setDisabled(page === totalPages - 1)
        )
    }

    const initial = buildPage(0)

    if (totalPages > 1) {
        initial.containers[0].addActionRowComponents(createButtons(0))
    }

    const message = await interaction.editReply({
        components: initial.containers,
        flags: initial.flags,
    })

    if (totalPages <= 1) return

    const collector = message.createMessageComponentCollector({
        time: PAGINATION_TIMEOUT,
        filter: (i) =>
            i.user.id === interaction.user.id &&
            (i.customId === 'lyrics_previous' || i.customId === 'lyrics_next'),
    })

    collector.on('collect', async (i) => {
        try {
            if (i.customId === 'lyrics_previous') {
                currentPage = Math.max(0, currentPage - 1)
            } else {
                currentPage = Math.min(totalPages - 1, currentPage + 1)
            }

            const page = buildPage(currentPage)
            page.containers[0].addActionRowComponents(
                createButtons(currentPage)
            )

            await i.update({
                components: page.containers,
                flags: page.flags,
            })
        } catch (error) {
            console.error('[LYRICS PAGINATION]', error)

            if (!i.replied && !i.deferred) {
                await replyError(i, 'Could not load that lyrics page.').catch(
                    () => {}
                )
            }
        }
    })

    collector.on('end', async () => {
        try {
            // Keep the current page, just drop the buttons.
            const page = buildPage(currentPage)
            await interaction.editReply({
                components: page.containers,
                flags: page.flags,
            })
        } catch {}
    })
}
