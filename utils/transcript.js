// utils/transcript.js
// Discord-style HTML transcript builder + Cloudflare Worker uploader.
//
// Renders: dark-theme layout, message grouping, avatars, role colors, replies (click to jump),
// slash-command headers, markdown, mentions, custom/jumbo emoji, image/video/audio/file attachments
// (spoilers + click-to-zoom), voice messages (waveform player), embeds (incl. GIF + video embeds),
// stickers, reactions, polls, forwarded messages, system messages, buttons/selects,
// Components V2 (containers, sections, thumbnails, media galleries, files, separators).
//
// Discord-hosted media (images, GIFs, small videos, voice messages, audio) is downloaded and inlined
// as data: URIs so the transcript keeps working after Discord's signed attachment links expire.
//
// config.json: transcriptWorker: { url, token } (global - one worker serves all guilds)

const {
    AttachmentBuilder,
    StickerFormatType,
    MessageType,
    MessageFlags,
} = require('discord.js')
const { transcriptWorker } = require('../config.json')

const TRANSCRIPT_MAX_MESSAGES = 1000
const GROUP_WINDOW_MS = 7 * 60 * 1000

const MB = 1024 * 1024
const INLINE_BUDGET_WORKER = 4 * MB // the worker rejects bodies over 5 MB (413), leave room for the text
const INLINE_BUDGET_FILE = 7 * MB // keeps the .html under Discord's 10 MB upload limit
const FILE_UPLOAD_LIMIT = 9.5 * MB
const MAX_IMAGE_BYTES = 4 * MB
const MAX_SMALL_BYTES = 150 * 1024 // avatars + emoji
const MAX_GIF_BYTES = 6 * MB // animated GIFs
const MAX_GIFV_BYTES = 3 * MB // Tenor/Giphy mp4 "gifv" embeds
const MAX_AUDIO_BYTES = 2 * MB // voice messages + audio files (ogg/opus ≈ 250 KB/min)
const MAX_VIDEO_BYTES = 4 * MB // video attachments; larger ones stay as remote links
const VOICE_FLAG = MessageFlags.IsVoiceMessage

// ---------- Escaping & icons ----------

const esc = (text) =>
    String(text ?? '').replace(
        /[&<>"']/g,
        (c) =>
            ({
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;',
            })[c]
    )

// Only http(s) links become clickable (no javascript:/data: hrefs from embed or component URLs).
const safeHref = (url) =>
    esc(/^https?:\/\//i.test(String(url ?? '')) ? url : '#')

const IMG_FALLBACK = `onerror="this.style.visibility='hidden'"`
const svg = (body, extra = '') =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" ${extra}>${body}</svg>`
const HASH_ICON = svg('<path d="M5 9h15M4 15h15M10 3 8 21M16 3l-2 18"/>')
const FILE_ICON = svg(
    '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'
)
const AUDIO_ICON = svg(
    '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>'
)
const FORWARD_ICON = svg(
    '<path d="m15 4 6 6-6 6"/><path d="M21 10H9a6 6 0 0 0-6 6v3"/>'
)
const ARROW_ICON = svg('<path d="M4 12h14m-6-6 6 6-6 6"/>')

const hexOf = (n) =>
    typeof n === 'number' && n > 0
        ? `#${n.toString(16).padStart(6, '0')}`
        : null
const mediaUrl = (m) => m?.proxyURL ?? m?.url ?? null

const embedType = (e) => e.data?.type ?? e.type
const gifvSrc = (e) =>
    embedType(e) === 'gifv' && e.video?.url
        ? (e.video.proxyURL ?? e.video.url)
        : null
const hasVoiceFlag = (owner) =>
    VOICE_FLAG != null && Boolean(owner?.flags?.has?.(VOICE_FLAG))

function isVoiceAttachment(a, owner) {
    const type = a.contentType ?? ''
    if (type && !type.startsWith('audio/')) return false
    return Boolean(a.waveform) || hasVoiceFlag(owner)
}

function fmtDuration(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0))
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// A GIF-only message (just a Tenor/Giphy/image link) hides the URL, like Discord does.
function isLinkOnlyMedia(message) {
    const content = message.content?.trim()
    if (!content || !/^https?:\/\/\S+$/i.test(content)) return false
    const embeds = message.embeds ?? []
    return (
        embeds.length > 0 &&
        embeds.every((e) => ['gifv', 'image'].includes(embedType(e)))
    )
}

// ---------- Date helpers ----------

function fmtTime(ms) {
    const d = new Date(ms)
    const h = d.getUTCHours()
    return `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}
function fmtDate(ms) {
    const d = new Date(ms)
    return `${String(d.getUTCMonth() + 1).padStart(2, '0')}/${String(d.getUTCDate()).padStart(2, '0')}/${d.getUTCFullYear()} ${fmtTime(ms)}`
}
const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10)
const fmtDay = (ms) =>
    new Date(ms).toLocaleDateString('en-US', {
        timeZone: 'UTC',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    })
const fmtWeekday = (ms) =>
    new Date(ms).toLocaleDateString('en-US', {
        timeZone: 'UTC',
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    })

function fmtStamp(ms, style) {
    switch (style) {
        case 't':
        case 'T':
            return fmtTime(ms)
        case 'd':
            return fmtDate(ms).split(' ')[0]
        case 'D':
            return fmtDay(ms)
        case 'F':
            return `${fmtWeekday(ms)} ${fmtTime(ms)}`
        case 'f':
            return `${fmtDay(ms)} ${fmtTime(ms)}`
        default:
            return fmtDate(ms) // 'R' (relative) is shown as an absolute date in a static transcript
    }
}

function formatBytes(n) {
    if (!Number.isFinite(n)) return ''
    if (n < 1024) return `${n} B`
    if (n < MB) return `${(n / 1024).toFixed(1)} KB`
    return `${(n / MB).toFixed(1)} MB`
}

// ---------- Message collection ----------

async function collectWithMeta(channel) {
    const collected = []
    let before = null
    let truncated = false
    let incomplete = false

    for (;;) {
        let batch = null
        for (let attempt = 0; attempt < 2 && !batch; attempt += 1) {
            try {
                batch = await channel.messages.fetch({
                    limit: 100,
                    ...(before ? { before } : {}),
                })
            } catch (err) {
                console.error('[transcript] message fetch failed:', err.message)
                if (attempt === 0) await new Promise((r) => setTimeout(r, 1500))
            }
        }
        if (!batch) {
            incomplete = true
            break
        }
        if (!batch.size) break
        collected.push(...batch.values())
        before = batch.last().id
        if (batch.size < 100) break
        if (collected.length >= TRANSCRIPT_MAX_MESSAGES) {
            truncated = true
            break
        }
    }

    if (collected.length > TRANSCRIPT_MAX_MESSAGES) {
        collected.length = TRANSCRIPT_MAX_MESSAGES
        truncated = true
    }
    return { messages: collected.reverse(), truncated, incomplete }
}

async function collectTranscriptMessages(channel) {
    return (await collectWithMeta(channel)).messages
}

// ---------- Media inlining ----------

const DISCORD_HOST = /(^|\.)(discordapp\.(com|net)|discord\.(com|media))$/i
const EMOJI_RE = /<(a?):\w+:(\d+)>/g

// Only Discord-hosted URLs are ever fetched by the bot (prevents SSRF through attacker-controlled embed URLs).
function allowedHost(url) {
    try {
        const u = new URL(url)
        return u.protocol === 'https:' && DISCORD_HOST.test(u.hostname)
    } catch {
        return false
    }
}

const emojiUrl = (id, animated) =>
    `https://cdn.discordapp.com/emojis/${id}.${animated ? 'gif' : 'png'}?size=48`

function userAvatarUrl(user, member) {
    const opts = { extension: 'png', size: 64, forceStatic: true }
    return (
        member?.displayAvatarURL?.(opts) ??
        user?.displayAvatarURL?.(opts) ??
        null
    )
}

function walkComponents(list, visit) {
    for (const c of list ?? []) {
        if (!c) continue
        visit(c)
        if (c.accessory) visit(c.accessory)
        walkComponents(c.components, visit)
    }
}

const bodiesOf = (m) => [m, ...(m.messageSnapshots?.values?.() ?? [])]

function collectMedia(messages) {
    const small = new Set()
    const big = new Set()
    const audio = new Set()
    const video = new Set()
    const gifVideo = new Set()
    const addSmall = (u) => u && small.add(u)
    const addBig = (u) => u && big.add(u)
    const addAudio = (u) => u && audio.add(u)
    const addVideo = (u) => u && video.add(u)
    const addGifVideo = (u) => u && gifVideo.add(u)
    const addEmojis = (text) => {
        if (!text) return
        for (const m of String(text).matchAll(EMOJI_RE))
            addSmall(emojiUrl(m[2], m[1] === 'a'))
    }

    for (const m of messages) {
        addSmall(authorInfo(m).avatar)
        const cmdUser = m.interactionMetadata?.user ?? m.interaction?.user
        if (cmdUser) addSmall(userAvatarUrl(cmdUser, null))

        for (const b of bodiesOf(m)) {
            addEmojis(b.content)
            for (const a of b.attachments?.values() ?? []) {
                const type = a.contentType ?? ''
                if (type.startsWith('image/')) addBig(a.url)
                else if (type.startsWith('video/')) addVideo(a.url)
                else if (type.startsWith('audio/') || isVoiceAttachment(a, b))
                    addAudio(a.url)
            }
            for (const e of b.embeds ?? []) {
                addEmojis(e.title)
                addEmojis(e.description)
                for (const f of e.fields ?? []) {
                    addEmojis(f.name)
                    addEmojis(f.value)
                }
                addBig(mediaUrl(e.image))
                addBig(mediaUrl(e.thumbnail)) // also serves as the gifv poster frame
                addGifVideo(gifvSrc(e))
                addSmall(e.author?.proxyIconURL ?? e.author?.iconURL)
                addSmall(e.footer?.proxyIconURL ?? e.footer?.iconURL)
            }
            for (const st of b.stickers?.values() ?? [])
                if (st.format !== StickerFormatType.Lottie) addBig(st.url)
            walkComponents(b.components, (c) => {
                addEmojis(c.content)
                addBig(mediaUrl(c.media))
                for (const item of c.items ?? []) addBig(mediaUrl(item?.media))
                if (c.emoji?.id)
                    addSmall(emojiUrl(c.emoji.id, c.emoji.animated))
            })
        }
        for (const r of m.reactions?.cache?.values() ?? []) {
            if (r.emoji?.id) addSmall(emojiUrl(r.emoji.id, r.emoji.animated))
        }
    }
    return { small, big, audio, video, gifVideo }
}

async function inlineAll(messages, maxTotalBytes) {
    const map = new Map()
    if (maxTotalBytes <= 0) return map
    let used = 0
    // The budget tracks the base64-encoded size, since that is what ends up in the HTML.
    const encoded = (n) => Math.ceil((n * 4) / 3)

    // limitFor(contentType) -> max raw bytes allowed for that type (0 = don't inline)
    const run = async (urls, limitFor) => {
        const queue = [...urls].filter((u) => !map.has(u) && allowedHost(u))
        const worker = async () => {
            while (queue.length && used < maxTotalBytes) {
                const url = queue.shift()
                try {
                    const res = await fetch(url, {
                        signal: AbortSignal.timeout(20_000),
                    })
                    if (!res.ok || !allowedHost(res.url || url)) continue
                    const type = (res.headers.get('content-type') ?? '')
                        .split(';')[0]
                        .trim()
                        .toLowerCase()
                    const limit = limitFor(type)
                    if (!limit) continue
                    const declared =
                        Number(res.headers.get('content-length')) || 0
                    if (
                        declared > limit ||
                        used + encoded(declared) > maxTotalBytes
                    )
                        continue
                    const buf = Buffer.from(await res.arrayBuffer())
                    if (
                        buf.length > limit ||
                        used + encoded(buf.length) > maxTotalBytes
                    )
                        continue
                    used += encoded(buf.length)
                    map.set(
                        url,
                        `data:${type};base64,${buf.toString('base64')}`
                    )
                } catch {
                    // keep the original URL if a download fails
                }
            }
        }
        await Promise.all(Array.from({ length: 8 }, worker))
    }

    const { small, big, audio, video, gifVideo } = collectMedia(messages)
    // Order = priority when the budget runs out: tiny stuff first, then voice/audio, images, gifv, and videos last.
    await run(small, (t) => (t.startsWith('image/') ? MAX_SMALL_BYTES : 0))
    await run(audio, (t) =>
        t.startsWith('audio/') || t === 'application/ogg' ? MAX_AUDIO_BYTES : 0
    )
    await run(big, (t) =>
        t === 'image/gif'
            ? MAX_GIF_BYTES
            : t.startsWith('image/')
              ? MAX_IMAGE_BYTES
              : 0
    )
    await run(gifVideo, (t) => (t.startsWith('video/') ? MAX_GIFV_BYTES : 0))
    await run(video, (t) => (t.startsWith('video/') ? MAX_VIDEO_BYTES : 0))
    return map
}

// ---------- Resolvers ----------

function makeResolvers(channel) {
    const guild = channel.guild
    const client = channel.client
    return {
        user(id, message) {
            const m =
                message?.mentions?.members?.get?.(id) ??
                guild?.members?.cache?.get(id)
            const u =
                message?.mentions?.users?.get?.(id) ??
                client?.users?.cache?.get(id)
            return (
                m?.displayName ??
                u?.displayName ??
                u?.globalName ??
                u?.username ??
                id
            )
        },
        role(id) {
            const r = guild?.roles?.cache?.get(id)
            return r
                ? { name: r.name, color: r.color ? hexOf(r.color) : null }
                : { name: 'unknown-role', color: null }
        },
        channel: (id) =>
            guild?.channels?.cache?.get(id)?.name ?? 'unknown-channel',
        src: (u) => u, // replaced with the inlined-media lookup once media is downloaded
    }
}

// ---------- Markdown rendering ----------

const JUMBO_SCAN = /<a?:\w+:\d+>|\p{Extended_Pictographic}/gu
const JUMBO_RE =
    /^(?:\s*(?:<a?:\w+:\d+>|\p{Extended_Pictographic}[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}\p{Extended_Pictographic}]*))+\s*$/u
const isJumbo = (text) =>
    Boolean(text) &&
    JUMBO_RE.test(text) &&
    (text.match(JUMBO_SCAN) ?? []).length <= 27

function renderMarkdown(text, res, message, { flat = false } = {}) {
    const stash = []
    const keep = (html) => `\u0000${stash.push(html) - 1}\u0000`
    let s = esc(flat ? String(text).replace(/\s*\n\s*/g, ' ') : text)

    s = s.replace(/```(?:[a-z0-9+#.-]*\n)?([\s\S]*?)```/gi, (_, code) =>
        keep(
            flat
                ? `<code class="inline">${code.trim()}</code>`
                : `<pre class="codeblock"><code>${code.replace(/^\n|\n$/g, '')}</code></pre>`
        )
    )
    s = s.replace(/`([^`\n]+?)`/g, (_, code) =>
        keep(`<code class="inline">${code}</code>`)
    )
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) =>
        keep(
            `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
        )
    )
    s = s.replace(/&lt;(https?:\/\/[^\s]+?)&gt;/g, (_, url) =>
        keep(
            `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`
        )
    )
    s = s.replace(/https?:\/\/[^\s\u0000]+/g, (raw) => {
        let url = raw
        let tail = ''
        for (;;) {
            const m = url.match(
                /(?:&quot;|&#39;|&lt;|&gt;|[.,:!?*_~|'"\]]|\))$/
            )
            if (!m) break
            if (
                m[0] === ')' &&
                (url.match(/\(/g) ?? []).length >=
                    (url.match(/\)/g) ?? []).length
            )
                break
            url = url.slice(0, -m[0].length)
            tail = m[0] + tail
        }
        return (
            keep(
                `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`
            ) + tail
        )
    })

    s = s.replace(/&lt;@!?(\d+)&gt;/g, (_, id) =>
        keep(`<span class="mention">@${esc(res.user(id, message))}</span>`)
    )
    s = s.replace(/&lt;@&amp;(\d+)&gt;/g, (_, id) => {
        const r = res.role(id)
        const style = r.color
            ? ` style="color:${r.color};background:${r.color}33"`
            : ''
        return keep(`<span class="mention"${style}>@${esc(r.name)}</span>`)
    })
    s = s.replace(/&lt;#(\d+)&gt;/g, (_, id) =>
        keep(`<span class="mention">#${esc(res.channel(id))}</span>`)
    )
    s = s.replace(/&lt;\/([\w -]+):\d+&gt;/g, (_, name) =>
        keep(`<span class="mention">/${name}</span>`)
    )
    s = s.replace(/&lt;(a?):(\w+):(\d+)&gt;/g, (_, animated, name, id) =>
        keep(
            `<img class="emoji" alt=":${name}:" title=":${name}:" src="${esc(res.src(emojiUrl(id, animated === 'a')))}" ${IMG_FALLBACK}>`
        )
    )
    s = s.replace(/&lt;t:(-?\d+)(?::([tTdDfFR]))?&gt;/g, (_, secs, style) =>
        keep(
            `<span class="mention">${esc(fmtStamp(Number(secs) * 1000, style))}</span>`
        )
    )
    s = s.replace(/@(everyone|here)\b/g, (m) =>
        keep(`<span class="mention">${m}</span>`)
    )

    const inline = (line) =>
        line
            .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
            .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
            .replace(/__(.+?)__/g, '<u>$1</u>')
            .replace(/\*(?!\s)(.+?)\*/g, '<em>$1</em>')
            .replace(/(^|[^\w])_(?!\s)(.+?)_(?!\w)/g, '$1<em>$2</em>')
            .replace(/~~(.+?)~~/g, '<s>$1</s>')
            .replace(
                /\|\|(.+?)\|\|/g,
                `<span class="spoiler" onclick="this.classList.toggle('revealed')">$1</span>`
            )

    const out = []
    let buf = []
    let quoteRest = false
    const flush = () => {
        if (buf.length) {
            out.push(buf.join('<br>'))
            buf = []
        }
    }
    for (const raw of flat ? [] : s.split('\n')) {
        let m
        const only = raw.trim().match(/^\u0000(\d+)\u0000$/)
        if (only && stash[Number(only[1])].startsWith('<pre')) {
            flush()
            out.push(raw.trim())
        } else if ((m = raw.match(/^&gt;&gt;&gt; ?(.*)$/))) {
            flush()
            quoteRest = true
            out.push(`<div class="quote">${inline(m[1])}</div>`)
        } else if (quoteRest) {
            flush()
            out.push(`<div class="quote">${inline(raw)}</div>`)
        } else if ((m = raw.match(/^(#{1,3}) (.+)$/))) {
            flush()
            out.push(`<div class="h h${m[1].length}">${inline(m[2])}</div>`)
        } else if ((m = raw.match(/^-# (.+)$/))) {
            flush()
            out.push(`<div class="subtext">${inline(m[1])}</div>`)
        } else if ((m = raw.match(/^&gt; ?(.*)$/))) {
            flush()
            out.push(`<div class="quote">${inline(m[1])}</div>`)
        } else if ((m = raw.match(/^\s*(\d+)\. (.+)$/))) {
            flush()
            out.push(
                `<div class="li ol"><span class="n">${m[1]}.</span>${inline(m[2])}</div>`
            )
        } else if ((m = raw.match(/^\s*[-*] (.+)$/))) {
            flush()
            out.push(`<div class="li">${inline(m[1])}</div>`)
        } else {
            buf.push(inline(raw))
        }
    }
    flush()
    if (flat) out.push(inline(s))

    let html = out.join('')
    for (let i = 0; i < 3 && html.includes('\u0000'); i += 1) {
        html = html.replace(
            /\u0000(\d+)\u0000/g,
            (_, idx) => stash[Number(idx)] ?? ''
        )
    }
    return html
}

// ---------- Author info ----------

function authorInfo(message) {
    const author = message.author ?? {
        id: message.authorId ?? 'unknown',
        username: 'Unknown',
    }
    const color = message.member?.displayHexColor
    return {
        id: author.id,
        name:
            message.member?.displayName ??
            author.displayName ??
            author.globalName ??
            author.username ??
            author.tag ??
            'Unknown',
        color: color && color !== '#000000' ? color : null,
        avatar: userAvatarUrl(author, message.member),
        bot: Boolean(author.bot || message.webhookId),
    }
}

// ---------- Image + attachment rendering ----------

function fitSize(w, h, maxW = 400, maxH = 300) {
    if (!w || !h) return ''
    const r = Math.min(1, maxW / w, maxH / h)
    return ` width="${Math.round(w * r)}" height="${Math.round(h * r)}"`
}

function zoomImg(res, url, cls, alt = '', dims = '') {
    if (!url) return ''
    return `<img class="${cls} zoom" src="${esc(res.src(url))}" data-orig="${safeHref(url)}" alt="${esc(alt)}"${dims} ${IMG_FALLBACK}>`
}

const spoilerWrap = (inner) =>
    `<span class="spoiler att" onclick="if(!this.classList.contains('revealed')){this.classList.add('revealed');event.stopPropagation()}">${inner}</span>`

function fileCard(url, name, size, icon = FILE_ICON, extra = '') {
    return `<div class="file"><div class="file-ico">${icon}</div><div class="file-meta"><a href="${safeHref(url)}" target="_blank" rel="noopener">${esc(name)}</a><div class="file-size">${formatBytes(size)}</div>${extra}</div></div>`
}

const PLAY_ICON = `<svg class="play" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`
const PAUSE_ICON = `<svg class="pause" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>`

// Discord sends the waveform as base64 bytes (0-255 amplitude). Downsample to `count` bars.
function waveformHeights(b64, count = 48) {
    let samples = []
    try {
        samples = [...Buffer.from(String(b64 ?? ''), 'base64')]
    } catch {
        /* ignore */
    }
    if (!samples.length)
        return Array.from({ length: count }, (_, i) => 25 + ((i * 7) % 5) * 10)
    return Array.from({ length: count }, (_, i) => {
        const start = Math.floor((i * samples.length) / count)
        const end = Math.max(
            start + 1,
            Math.floor(((i + 1) * samples.length) / count)
        )
        const slice = samples.slice(start, end)
        const avg = slice.reduce((n, v) => n + v, 0) / slice.length
        return Math.max(10, Math.round((avg / 255) * 100))
    })
}

function renderVoice(a, res) {
    const dur = Number.isFinite(a.duration) ? a.duration : 0
    const bars = waveformHeights(a.waveform)
        .map((h) => `<i style="height:${h}%"></i>`)
        .join('')
    return `<div class="voice" data-dur="${dur}"><button type="button" class="v-btn" aria-label="Play voice message">${PLAY_ICON}${PAUSE_ICON}</button><div class="v-wave">${bars}</div><span class="v-time">${fmtDuration(dur)}</span><audio preload="none" src="${esc(res.src(a.url))}"></audio></div>`
}

function renderAttachment(a, res, owner) {
    if (isVoiceAttachment(a, owner)) return renderVoice(a, res)
    const type = a.contentType ?? ''
    if (type.startsWith('image/')) {
        const img = zoomImg(
            res,
            a.url,
            'att-img',
            a.description ?? a.name ?? '',
            fitSize(a.width, a.height)
        )
        return a.spoiler ? spoilerWrap(img) : img
    }
    if (type.startsWith('video/')) {
        const src = res.src(a.url)
        const inlined = src.startsWith('data:')
        const v = `<video class="att-img" controls preload="metadata" src="${esc(src)}"></video>`
        // Not inlined (too big / over budget): the Discord link works for a while, so say so and offer a download.
        const note = inlined
            ? ''
            : `<div class="vid-note">Hosted on Discord and may expire${a.size ? ` • ${formatBytes(a.size)}` : ''} • <a href="${safeHref(a.url)}" target="_blank" rel="noopener">${esc(a.name ?? 'Download')}</a></div>`
        const wrapped = a.spoiler ? spoilerWrap(v) : v
        return note ? `<div class="vid">${wrapped}${note}</div>` : wrapped
    }
    if (type.startsWith('audio/')) {
        return fileCard(
            a.url,
            a.name ?? 'audio',
            a.size,
            AUDIO_ICON,
            `<audio controls preload="none" src="${esc(res.src(a.url))}"></audio>`
        )
    }
    return fileCard(a.url, a.name ?? 'file', a.size)
}

// ---------- Embed rendering ----------

function renderGifv(embed, res) {
    const src = embed.video.proxyURL ?? embed.video.url
    const poster = mediaUrl(embed.thumbnail)
    return `<div class="gif"><video class="att-img" autoplay loop muted playsinline preload="metadata" src="${esc(res.src(src))}"${poster ? ` poster="${esc(res.src(poster))}"` : ''}${fitSize(embed.video.width, embed.video.height)} onclick="this.paused?this.play():this.pause()"></video><span class="gif-badge">GIF</span></div>`
}

function renderEmbed(embed, res, message) {
    const type = embedType(embed)

    if (type === 'gifv' && embed.video?.url) return renderGifv(embed, res)

    const hasText =
        embed.title ||
        embed.description ||
        embed.fields?.length ||
        embed.author?.name ||
        embed.footer?.text
    if (!hasText) {
        const img = embed.image ?? embed.thumbnail
        return img
            ? zoomImg(
                  res,
                  mediaUrl(img),
                  'att-img',
                  '',
                  fitSize(img.width, img.height)
              )
            : ''
    }

    const isVideo = type === 'video' && embed.video?.url && embed.thumbnail?.url
    const parts = []

    if (embed.provider?.name && !embed.author?.name)
        parts.push(`<div class="e-provider">${esc(embed.provider.name)}</div>`)
    if (embed.author?.name) {
        const icon = embed.author.proxyIconURL ?? embed.author.iconURL
        parts.push(
            `<div class="e-author">${icon ? `<img src="${esc(res.src(icon))}" alt="" ${IMG_FALLBACK}>` : ''}<span>${esc(embed.author.name)}</span></div>`
        )
    }
    if (embed.title) {
        parts.push(
            `<div class="e-title">${embed.url ? `<a href="${safeHref(embed.url)}" target="_blank" rel="noopener">${esc(embed.title)}</a>` : esc(embed.title)}</div>`
        )
    }
    if (embed.description) {
        parts.push(
            `<div class="e-desc">${renderMarkdown(embed.description, res, message)}</div>`
        )
    }

    const fields = embed.fields ?? []
    if (fields.length) {
        const rows = []
        let run = []
        const flushRun = () => {
            if (run.length) {
                rows.push(run)
                run = []
            }
        }
        for (const f of fields) {
            if (f.inline) {
                run.push(f)
                if (run.length === 3) flushRun()
            } else {
                flushRun()
                rows.push([f])
            }
        }
        flushRun()
        for (const row of rows) {
            parts.push(
                `<div class="e-fields" style="grid-template-columns:repeat(${row.length},minmax(0,1fr))">${row.map((f) => `<div class="e-field"><div class="e-fname">${esc(f.name)}</div><div class="e-fvalue">${renderMarkdown(f.value ?? '', res, message)}</div></div>`).join('')}</div>`
            )
        }
    }

    if (isVideo) {
        parts.push(
            `<a class="e-play" href="${safeHref(embed.url ?? embed.video.url)}" target="_blank" rel="noopener"><img class="e-image" src="${esc(res.src(mediaUrl(embed.thumbnail)))}" alt="" ${IMG_FALLBACK}><span class="play"></span></a>`
        )
    } else if (embed.image?.url) {
        parts.push(zoomImg(res, mediaUrl(embed.image), 'e-image'))
    }

    if (embed.footer?.text || embed.timestamp) {
        const when = embed.timestamp ? Date.parse(embed.timestamp) : NaN
        const bits = [
            embed.footer?.text ? esc(embed.footer.text) : null,
            Number.isFinite(when) ? esc(fmtDate(when)) : null,
        ]
            .filter(Boolean)
            .join(' • ')
        const icon = embed.footer?.proxyIconURL ?? embed.footer?.iconURL
        parts.push(
            `<div class="e-footer">${icon ? `<img src="${esc(res.src(icon))}" alt="" ${IMG_FALLBACK}>` : ''}<span>${bits}</span></div>`
        )
    }

    const thumb =
        !isVideo && embed.thumbnail?.url
            ? zoomImg(res, mediaUrl(embed.thumbnail), 'e-thumb')
            : ''
    const color = hexOf(embed.color) ?? 'var(--embed-bar)'
    return `<div class="embed${thumb ? ' has-thumb' : ''}" style="border-left-color:${color}">${parts.join('')}${thumb}</div>`
}

// ---------- Components rendering (incl. Components V2) ----------

const BUTTON_STYLE_CLASS = {
    1: 'primary',
    2: 'secondary',
    3: 'success',
    4: 'danger',
    5: 'link',
}

function renderEmojiRef(emoji, res) {
    if (!emoji) return ''
    if (emoji.id)
        return `<img class="emoji sm" alt="" src="${esc(res.src(emojiUrl(emoji.id, emoji.animated)))}" ${IMG_FALLBACK}>`
    return esc(emoji.name ?? '')
}

function renderButton(c, res) {
    const cls = BUTTON_STYLE_CLASS[c.style] ?? 'secondary'
    return `<span class="btn ${cls}${c.disabled ? ' disabled' : ''}">${renderEmojiRef(c.emoji, res)}${esc(c.label ?? '')}${c.style === 5 ? '<span class="ext">↗</span>' : ''}</span>`
}

function renderGallery(items, res) {
    const list = (items ?? []).filter((i) => i?.media)
    if (!list.length) return ''
    const cols =
        list.length === 1 ? 1 : list.length === 2 || list.length === 4 ? 2 : 3
    const cells = list
        .map((i) => {
            const img = zoomImg(
                res,
                mediaUrl(i.media),
                'g-img',
                i.description ?? ''
            )
            return `<div class="g-item">${i.spoiler ? spoilerWrap(img) : img}</div>`
        })
        .join('')
    return `<div class="gallery${cols === 1 ? ' single' : ''}" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${cells}</div>`
}

function renderComponents(components, res, message) {
    const out = []
    for (const comp of components ?? []) {
        if (!comp) continue
        const t = comp.type
        if (t === 1) {
            const items = (comp.components ?? [])
                .map((c) => {
                    if (c.type === 2) return renderButton(c, res)
                    if ([3, 5, 6, 7, 8].includes(c.type))
                        return `<div class="select"><span>${esc(c.placeholder ?? 'Make a selection')}</span><i>⌄</i></div>`
                    return ''
                })
                .join('')
            if (items) out.push(`<div class="actions">${items}</div>`)
        } else if (t === 17) {
            const color = hexOf(comp.accentColor ?? comp.accent_color)
            const inner = renderComponents(comp.components, res, message)
            if (inner)
                out.push(
                    `<div class="embed container${color ? '' : ' no-accent'}" style="${color ? `border-left-color:${color}` : ''}">${inner}</div>`
                )
        } else if (t === 9) {
            const acc = comp.accessory
            let side = ''
            if (acc?.type === 11 && acc.media)
                side = zoomImg(
                    res,
                    mediaUrl(acc.media),
                    'sec-thumb',
                    acc.description ?? ''
                )
            else if (acc?.type === 2) side = renderButton(acc, res)
            out.push(
                `<div class="section"><div class="section-main">${renderComponents(comp.components, res, message)}</div>${side ? `<div class="section-side">${side}</div>` : ''}</div>`
            )
        } else if (t === 10) {
            out.push(
                `<div class="e-desc">${renderMarkdown(comp.content ?? '', res, message)}</div>`
            )
        } else if (t === 11 && comp.media) {
            out.push(
                zoomImg(
                    res,
                    mediaUrl(comp.media),
                    'att-img',
                    comp.description ?? ''
                )
            )
        } else if (t === 12) {
            out.push(renderGallery(comp.items, res))
        } else if (t === 13) {
            const url = comp.file?.url
            if (url) {
                let name = comp.name
                if (!name) {
                    try {
                        name = decodeURIComponent(
                            new URL(url).pathname.split('/').pop()
                        )
                    } catch {
                        name = 'file'
                    }
                }
                out.push(fileCard(url, name, comp.size))
            }
        } else if (t === 14) {
            out.push('<hr class="sep-line">')
        }
    }
    return out.join('')
}

// ---------- Polls & reactions ----------

function renderPoll(poll) {
    const answers = [...(poll?.answers?.values?.() ?? [])]
    if (!answers.length) return ''
    const total = answers.reduce((n, a) => n + (a.voteCount ?? 0), 0)
    const rows = answers
        .map((a) => {
            const votes = a.voteCount ?? 0
            const pct = total ? Math.round((votes / total) * 100) : 0
            return `<div class="poll-ans"><div class="poll-bar" style="width:${pct}%"></div><span class="poll-text">${esc(a.text ?? '')}</span><span class="poll-votes">${votes} • ${pct}%</span></div>`
        })
        .join('')
    return `<div class="poll"><div class="poll-q">${esc(poll.question?.text ?? 'Poll')}</div><div class="poll-sub">${poll.allowMultiselect ? 'Select one or more answers' : 'Select one answer'}</div>${rows}<div class="poll-foot">${total} vote${total === 1 ? '' : 's'}</div></div>`
}

function renderReactions(message, res) {
    const list = [...(message.reactions?.cache?.values() ?? [])]
    if (!list.length) return ''
    return `<div class="reactions">${list
        .map((r) => {
            const emoji = r.emoji?.id
                ? `<img class="emoji sm" alt="" src="${esc(res.src(emojiUrl(r.emoji.id, r.emoji.animated)))}" ${IMG_FALLBACK}>`
                : esc(r.emoji?.name ?? '')
            return `<span class="reaction">${emoji}<span>${r.count ?? 1}</span></span>`
        })
        .join('')}</div>`
}

// ---------- Message body ----------

function renderMessageBody(message, res) {
    // Deferred interaction replies that were never edited (e.g. the Close button's deferReply) stay in Discord's loading state.
    if (message.flags?.has?.(MessageFlags.Loading)) {
        return `<div class="content thinking"><em>${esc(authorInfo(message).name)} is thinking…</em></div>`
    }
    const out = []
    if (message.content && !isLinkOnlyMedia(message)) {
        out.push(
            `<div class="content${isJumbo(message.content) ? ' jumbo' : ''}">${renderMarkdown(message.content, res, message)}${message.editedTimestamp ? '<span class="edited">(edited)</span>' : ''}</div>`
        )
    }
    for (const a of message.attachments?.values() ?? [])
        out.push(renderAttachment(a, res, message))
    for (const e of message.embeds ?? []) out.push(renderEmbed(e, res, message))
    for (const st of message.stickers?.values() ?? []) {
        out.push(
            st.format === StickerFormatType.Lottie
                ? `<div class="content"><em class="muted">[sticker: ${esc(st.name)}]</em></div>`
                : `<img class="sticker" src="${esc(res.src(st.url))}" alt="${esc(st.name)}" title="${esc(st.name)}" ${IMG_FALLBACK}>`
        )
    }
    if (message.poll) out.push(renderPoll(message.poll))
    const comps = renderComponents(message.components, res, message)
    if (comps) out.push(comps)

    let forwarded = false
    for (const snap of message.messageSnapshots?.values?.() ?? []) {
        forwarded = true
        const when = snap.createdTimestamp
            ? ` • ${esc(fmtDate(snap.createdTimestamp))}`
            : ''
        out.push(
            `<div class="fwd"><div class="fwd-label">${FORWARD_ICON}<span>Forwarded${when}</span></div>${renderMessageBody(snap, res)}</div>`
        )
    }

    const reactions = renderReactions(message, res)
    if (reactions) out.push(reactions)
    if (!out.length && !forwarded)
        out.push(
            '<div class="content"><em class="muted">[no text content]</em></div>'
        )
    return out.join('')
}

// ---------- Reply, command and system headers ----------

function renderReply(message, byId, res) {
    if (message.messageSnapshots?.size) return '' // forwards are not replies
    const refId = message.reference?.messageId
    if (!refId) return ''
    const ref = byId.get(refId)
    if (!ref)
        return `<div class="reply"><span class="reply-line"></span><span class="reply-text"><em>Original message was deleted or could not be loaded</em></span></div>`
    const info = authorInfo(ref)
    // Render the quoted text like Discord does: mentions/emoji resolved, markdown flattened to one line.
    const raw = String(ref.content ?? '')
        .trim()
        .slice(0, 300)
        .replace(/<[^>]*$/, '')
    const text = raw
        ? renderMarkdown(raw, res, ref, { flat: true })
        : esc(
              hasVoiceFlag(ref)
                  ? 'Voice message'
                  : ref.attachments?.size
                    ? 'Click to see attachment'
                    : ref.embeds?.length
                      ? 'Click to see embed'
                      : ref.components?.length
                        ? 'Click to see message'
                        : ''
          )
    return `<a class="reply" href="#m-${esc(ref.id)}"><span class="reply-line"></span>${info.avatar ? `<img class="reply-avatar" src="${esc(res.src(info.avatar))}" alt="" ${IMG_FALLBACK}>` : ''}<span class="reply-name"${info.color ? ` style="color:${info.color}"` : ''}>@${esc(info.name)}</span><span class="reply-text">${text}</span></a>`
}

const commandOf = (message) => message.interaction?.commandName ?? null

function renderCommandHeader(message, res) {
    const cmd = commandOf(message)
    if (!cmd) return ''
    const user = message.interactionMetadata?.user ?? message.interaction?.user
    const avatar = userAvatarUrl(user, null)
    const name =
        user?.displayName ?? user?.globalName ?? user?.username ?? 'Unknown'
    return `<div class="reply"><span class="reply-line"></span>${avatar ? `<img class="reply-avatar" src="${esc(res.src(avatar))}" alt="" ${IMG_FALLBACK}>` : ''}<span class="reply-name">${esc(name)}</span><span class="reply-text">used <span class="cmd">/${esc(cmd)}</span></span></div>`
}

function systemText(message, res) {
    const targetId = message.mentions?.users?.first?.()?.id
    const target = targetId
        ? `<b>${esc(res.user(targetId, message))}</b>`
        : 'someone'
    switch (message.type) {
        case MessageType.RecipientAdd:
            return `added ${target} to the ticket.`
        case MessageType.RecipientRemove:
            return `removed ${target} from the ticket.`
        case MessageType.ChannelPinnedMessage:
            return 'pinned a message to this channel.'
        case MessageType.ChannelNameChange:
            return `changed the channel name: <b>${esc(message.content)}</b>`
        case MessageType.ChannelIconChange:
            return 'changed the channel icon.'
        case MessageType.UserJoin:
            return 'joined the server.'
        case MessageType.ThreadCreated:
            return `started a thread: <b>${esc(message.content)}</b>`
        default:
            return esc(message.content || 'performed an action.')
    }
}

// ---------- CSS ----------

const TRANSCRIPT_CSS = `
:root,[data-theme="dark"]{
color-scheme:dark;
--bg1:#313338;--bg2:#2b2d31;--bg3:#1e1f22;--bg-hover:#2e3035;--bg-input:#383a40;
--border:#3f4147;--border-embed:#232428;--line:#4e5058;
--text:#dbdee1;--strong:#f2f3f5;--soft:#b5bac1;--muted:#949ba4;--dim:#80848e;
--link:#00a8fc;--mention-bg:rgba(88,101,242,.3);--mention-fg:#c9cdfb;
--spoiler:#1e1f22;--spoiler-on:rgba(255,255,255,.1);
--embed-bar:#1e1f22;--icon-bg:#41434a;--scroll-thumb:#1a1b1e;--scroll-track:#2b2d31;
--topbar-shadow:0 1px 0 rgba(4,4,5,.2),0 1.5px 0 rgba(6,6,7,.05),0 2px 0 rgba(4,4,5,.05);
--poll-bar:rgba(88,101,242,.35);--target:rgba(240,177,50,.1)
}
[data-theme="light"]{
color-scheme:light;
--bg1:#ffffff;--bg2:#f2f3f5;--bg3:#e3e5e8;--bg-hover:#f7f7f8;--bg-input:#ebedef;
--border:#e3e5e8;--border-embed:#e3e5e8;--line:#c4c9ce;
--text:#313338;--strong:#060607;--soft:#4e5058;--muted:#5c5e66;--dim:#6d6f78;
--link:#006ce7;--mention-bg:rgba(88,101,242,.15);--mention-fg:#505cdc;
--spoiler:#b5bac1;--spoiler-on:rgba(6,6,7,.08);
--embed-bar:#c4c9ce;--icon-bg:#80848e;--scroll-thumb:#c1c3c7;--scroll-track:#f2f3f5;
--topbar-shadow:0 1px 0 rgba(6,6,7,.08);
--poll-bar:rgba(88,101,242,.25);--target:rgba(240,177,50,.15)
}
[data-theme="midnight"]{
color-scheme:dark;
--bg1:#000000;--bg2:#0a0a0b;--bg3:#161618;--bg-hover:#0d0d0e;--bg-input:#121214;
--border:#1f2023;--border-embed:#1b1b1d;--line:#3a3c41;
--text:#dbdee1;--strong:#f2f3f5;--soft:#b5bac1;--muted:#949ba4;--dim:#80848e;
--link:#00a8fc;--mention-bg:rgba(88,101,242,.3);--mention-fg:#c9cdfb;
--spoiler:#1a1b1e;--spoiler-on:rgba(255,255,255,.1);
--embed-bar:#2b2d31;--icon-bg:#1e1f22;--scroll-thumb:#1a1b1e;--scroll-track:#0a0a0b;
--topbar-shadow:0 1px 0 #1b1b1d;
--poll-bar:rgba(88,101,242,.35);--target:rgba(240,177,50,.1)
}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg1);color:var(--text);font-family:"gg sans","Noto Sans","Helvetica Neue",Helvetica,Arial,sans-serif;font-size:16px;line-height:1.375}
a{color:var(--link);text-decoration:none}a:hover{text-decoration:underline}
svg{display:block}
::-webkit-scrollbar{width:16px}::-webkit-scrollbar-track{background:var(--scroll-track)}::-webkit-scrollbar-thumb{background:var(--scroll-thumb);border:4px solid var(--scroll-track);border-radius:8px}
.topbar{position:sticky;top:0;z-index:10;height:48px;display:flex;align-items:center;gap:8px;padding:0 16px;background:var(--bg1);box-shadow:var(--topbar-shadow)}
.topbar svg{width:24px;height:24px;color:var(--dim);flex:none}
.topbar .name{font-weight:600;color:var(--strong);white-space:nowrap}
.topbar .sep{width:1px;height:24px;background:var(--border);margin:0 8px;flex:none}
.topbar .topic{min-width:0;color:var(--muted);font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.themes{margin-left:auto;display:flex;gap:8px;flex:none}
.themes button{width:24px;height:24px;padding:0;border:0;border-radius:50%;background:none;cursor:pointer;display:grid;place-items:center;outline:2px solid transparent;outline-offset:2px}
.themes button[aria-checked="true"]{outline-color:#5865f2}
.themes button:focus-visible{outline-color:var(--strong)}
.sw{width:20px;height:20px;border-radius:50%;border:1px solid rgba(128,132,142,.55)}
.sw-light{background:#ffffff}.sw-dark{background:#313338}.sw-midnight{background:#000000}
.chat{padding-bottom:8px}
.welcome{padding:16px 16px 8px}
.welcome .icon{width:68px;height:68px;border-radius:50%;background:var(--icon-bg);display:flex;align-items:center;justify-content:center;color:#fff;margin-bottom:8px}
.welcome .icon svg{width:42px;height:42px;color:#fff}
.welcome h1{margin:0 0 8px;font-size:32px;line-height:40px;color:var(--strong);font-weight:700}
.welcome p{margin:0;color:var(--soft)}
.welcome .info{margin-top:8px;font-size:14px;color:var(--muted)}
.notice{margin-top:12px;padding:8px 12px;border-radius:4px;background:rgba(240,177,50,.12);border-left:4px solid #f0b132;font-size:14px;color:var(--text)}
.divider{position:relative;margin:24px 16px 8px;border-top:1px solid var(--border);text-align:center;height:0}
.divider span{position:relative;top:-9px;background:var(--bg1);padding:0 4px;font-size:12px;font-weight:600;color:var(--muted)}
.msg{position:relative;padding:2px 48px 2px 72px;min-height:22px}
.msg:hover{background:var(--bg-hover)}
.msg:target{background:var(--target);box-shadow:inset 2px 0 0 #f0b132}
.msg.head{margin-top:17px}
.msg-body{position:relative}
.avatar{position:absolute;left:-56px;top:2px;width:40px;height:40px;border-radius:50%;background:#5865f2;object-fit:cover}
.msghead{margin:0;font-size:16px;line-height:22px;font-weight:500}
.uname{color:var(--strong);font-weight:500;margin-right:4px}
.uname:hover{text-decoration:underline;cursor:pointer}
.tag{display:inline-block;background:#5865f2;color:#fff;font-size:10px;font-weight:500;line-height:15px;padding:0 4px;border-radius:3px;margin:0 4px 0 0;vertical-align:top;position:relative;top:3px;text-transform:uppercase}
.time{margin-left:4px;font-size:12px;font-weight:500;color:var(--muted)}
.ctime{position:absolute;left:0;width:60px;text-align:right;font-size:11px;line-height:22px;color:var(--muted);visibility:hidden}
.msg:hover .ctime{visibility:visible}
.sys-ico{position:absolute;left:28px;top:4px;width:18px;height:18px;color:#23a559}
.sys .content{color:var(--muted)}.sys b{color:var(--strong);font-weight:500}
.content{font-size:16px;line-height:22px;overflow-wrap:anywhere;color:var(--text)}
.content.jumbo{font-size:44px;line-height:1.25}
.content.jumbo .emoji{width:48px;height:48px}
.content.thinking{color:var(--muted)}
.edited{font-size:10px;color:var(--muted);margin-left:4px}
.muted{color:var(--dim)}
.mention{background:var(--mention-bg);color:var(--mention-fg);border-radius:3px;padding:0 2px;font-weight:500;cursor:pointer}
.mention:hover{background:#5865f2;color:#fff}
.cmd{color:var(--mention-fg);font-weight:500}
.emoji{width:22px;height:22px;vertical-align:bottom;object-fit:contain}
.emoji.sm{width:16px;height:16px;vertical-align:middle}
code.inline{background:var(--bg2);border-radius:4px;padding:.2em;font-family:Consolas,"Andale Mono WT","Andale Mono","Lucida Console",Monaco,monospace;font-size:85%}
pre.codeblock{background:var(--bg2);border:1px solid var(--border-embed);border-radius:4px;padding:7px 9px;margin:6px 0 0;max-width:100%;font-family:Consolas,"Andale Mono WT","Andale Mono","Lucida Console",Monaco,monospace;font-size:14px;line-height:18px;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text)}
pre.codeblock code{font-family:inherit}
.h{font-weight:700;color:var(--strong);margin-top:8px}.h1{font-size:24px;line-height:30px}.h2{font-size:20px;line-height:25px}.h3{font-size:16px;line-height:22px}
.subtext{font-size:12px;line-height:16px;color:var(--muted)}
.quote{border-left:4px solid var(--line);padding-left:12px}
.li{position:relative;padding-left:24px}.li::before{content:"•";position:absolute;left:8px}
.li.ol::before{content:none}.li.ol .n{position:absolute;left:4px}
.spoiler{background:var(--spoiler);color:transparent;border-radius:3px;cursor:pointer;user-select:none}
.spoiler.revealed{background:var(--spoiler-on);color:inherit;cursor:default;user-select:auto}
.spoiler.att{position:relative;display:inline-block;margin-top:8px;border-radius:8px;overflow:hidden;min-width:120px;min-height:80px;vertical-align:top}
.spoiler.att>*{margin-top:0;visibility:hidden}
.spoiler.att.revealed>*{visibility:visible}
.spoiler.att:not(.revealed)::after{content:"SPOILER";position:absolute;inset:0;margin:auto;width:max-content;height:max-content;padding:4px 10px;border-radius:20px;background:rgba(0,0,0,.6);color:#fff;font-size:12px;font-weight:700;letter-spacing:.06em}
img.zoom{cursor:zoom-in}
.embed{position:relative;display:block;max-width:520px;margin-top:8px;background:var(--bg2);border:1px solid var(--border-embed);border-left:4px solid var(--embed-bar);border-radius:4px;padding:8px 16px 16px 12px}
.embed.has-thumb{padding-right:104px}
.embed.container.no-accent{border-left-width:1px;border-left-color:var(--border-embed);padding-left:16px}
.e-provider{margin-top:8px;font-size:12px;color:var(--soft)}
.e-author{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:14px;font-weight:600;color:var(--strong)}
.e-author img{width:24px;height:24px;border-radius:50%}
.e-title{margin-top:8px;font-size:16px;font-weight:600;color:var(--strong)}
.e-desc{margin-top:8px;font-size:14px;line-height:18px;color:var(--text);overflow-wrap:anywhere}
.e-fields{display:grid;gap:8px;margin-top:8px}
.e-fname{font-size:14px;font-weight:600;color:var(--strong);margin-bottom:2px}
.e-fvalue{font-size:14px;line-height:18px;overflow-wrap:anywhere}
.e-image{display:block;margin-top:16px;max-width:100%;border-radius:4px}
.e-thumb{position:absolute;right:16px;top:8px;width:80px;height:80px;border-radius:4px;object-fit:cover}
.e-footer{display:flex;align-items:center;gap:8px;margin-top:8px;font-size:12px;line-height:16px;color:var(--soft)}
.e-footer img{width:20px;height:20px;border-radius:50%}
.e-play{position:relative;display:block}
.e-play .play{position:absolute;inset:0;margin:auto;width:56px;height:56px;border-radius:50%;background:rgba(0,0,0,.65)}
.e-play .play::after{content:"";position:absolute;left:22px;top:16px;border-left:18px solid #fff;border-top:12px solid transparent;border-bottom:12px solid transparent}
.sep-line{border:0;border-top:1px solid var(--border);margin:8px 0}
.section{display:flex;gap:16px;align-items:flex-start;justify-content:space-between}
.section-main{min-width:0;flex:1}
.section-side{flex:none}
.sec-thumb{width:80px;height:80px;margin-top:8px;border-radius:6px;object-fit:cover}
.gallery{display:grid;gap:4px;margin-top:8px;max-width:400px;border-radius:8px;overflow:hidden}
.g-item{min-width:0;overflow:hidden}
.g-img{display:block;width:100%;aspect-ratio:1;object-fit:cover}
.gallery.single .g-img{aspect-ratio:auto;max-height:300px;object-fit:contain}
.att-img{display:block;max-width:100%;height:auto;max-height:300px;border-radius:8px;margin-top:8px;background:transparent}
video.att-img{max-width:400px;background:#000}
.vid{display:inline-block;max-width:100%;vertical-align:top}
.vid-note{margin-top:4px;font-size:12px;color:var(--muted);overflow-wrap:anywhere}
.sticker{display:block;width:160px;height:160px;margin-top:8px;object-fit:contain}
.file{display:flex;align-items:center;gap:10px;max-width:432px;margin-top:8px;padding:10px;background:var(--bg2);border:1px solid var(--border-embed);border-radius:8px}
.file-ico{flex:none;width:30px;height:30px;color:var(--soft)}.file-ico svg{width:100%;height:100%}
.file-meta{min-width:0}.file-meta a{overflow-wrap:anywhere}
.file-meta audio{display:block;margin-top:6px;width:260px;max-width:100%}
.file-size{font-size:12px;color:var(--muted)}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.btn{display:inline-flex;align-items:center;gap:6px;height:32px;padding:2px 16px;border-radius:3px;font-size:14px;font-weight:500;color:#fff;cursor:default;user-select:none}
.btn.primary{background:#5865f2}.btn.secondary,.btn.link{background:#4e5058}.btn.success{background:#248046}.btn.danger{background:#da373c}.btn.disabled{opacity:.5}
.btn .ext{font-size:12px;opacity:.8}
.select{display:flex;align-items:center;justify-content:space-between;width:100%;max-width:400px;padding:8px 12px;background:var(--bg3);border-radius:3px;font-size:14px;color:var(--muted)}
.select i{font-style:normal;font-size:18px;line-height:1}
.reactions{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}
.reaction{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 6px;border-radius:8px;background:var(--bg2);font-size:14px;font-weight:500;color:var(--soft)}
.poll{max-width:480px;margin-top:8px;padding:16px;background:var(--bg2);border:1px solid var(--border-embed);border-radius:8px}
.poll-q{font-size:16px;font-weight:700;color:var(--strong)}.poll-sub{margin:2px 0 12px;font-size:12px;color:var(--muted)}
.poll-ans{position:relative;display:flex;justify-content:space-between;gap:12px;margin-top:8px;padding:10px 12px;border-radius:6px;background:var(--bg3);overflow:hidden;font-size:14px}
.poll-bar{position:absolute;inset:0 auto 0 0;background:var(--poll-bar)}
.poll-text,.poll-votes{position:relative}.poll-votes{color:var(--soft);white-space:nowrap}
.poll-foot{margin-top:12px;font-size:12px;color:var(--muted)}
.fwd{margin-top:4px;padding-left:12px;border-left:4px solid var(--line)}
.fwd-label{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}.fwd-label svg{width:14px;height:14px;color:var(--muted)}
.reply{display:flex;align-items:center;gap:4px;height:22px;margin:0 0 2px -36px;font-size:14px;color:var(--soft);white-space:nowrap;overflow:hidden}
a.reply:hover{text-decoration:none}a.reply:hover .reply-text{color:var(--strong)}
.reply-line{flex:none;width:33px;height:11px;align-self:flex-end;margin-bottom:10px;border-left:2px solid var(--line);border-top:2px solid var(--line);border-top-left-radius:6px}
.reply-avatar{flex:none;width:16px;height:16px;border-radius:50%;background:#5865f2}
.reply-name{flex:none;font-weight:500;color:var(--strong);margin-right:2px}
.reply-text{overflow:hidden;text-overflow:ellipsis;color:var(--soft)}
.reply-text .emoji{width:16px;height:16px;vertical-align:middle}
.reply-text .mention{cursor:inherit}
.reply-text code.inline{font-size:80%}
.inputwrap{position:sticky;bottom:0;z-index:10;background:var(--bg1);padding:8px 16px 24px;margin-top:16px}
.input{background:var(--bg-input);border-radius:8px;padding:11px 16px;font-size:16px;color:var(--dim)}
#lb{display:none;position:fixed;inset:0;z-index:50;align-items:center;justify-content:center;flex-direction:column;gap:12px;background:rgba(0,0,0,.85);cursor:zoom-out}
#lb.on{display:flex}
#lb img{max-width:92vw;max-height:84vh;border-radius:6px;object-fit:contain}
#lb a{font-size:14px;font-weight:500;color:#00a8fc}
.gif{position:relative;display:inline-block;max-width:100%;margin-top:8px;vertical-align:top}
.gif .att-img{margin-top:0;cursor:pointer}
.gif-badge{position:absolute;left:8px;bottom:8px;padding:0 6px;border-radius:4px;background:rgba(0,0,0,.65);color:#fff;font-size:11px;font-weight:700;line-height:18px;pointer-events:none}
.voice{display:flex;align-items:center;gap:12px;width:100%;max-width:400px;margin-top:8px;padding:8px 14px 8px 8px;background:var(--bg2);border:1px solid var(--border-embed);border-radius:24px}
.v-btn{flex:none;width:36px;height:36px;padding:0;border:0;border-radius:50%;background:#5865f2;color:#fff;display:grid;place-items:center;cursor:pointer}
.v-btn:hover{background:#4752c4}
.v-btn svg{width:18px;height:18px}
.v-btn .pause,.voice.playing .v-btn .play{display:none}
.voice.playing .v-btn .pause{display:block}
.v-wave{flex:1;min-width:0;display:flex;align-items:center;gap:2px;height:32px;cursor:pointer}
.v-wave i{flex:1;min-width:2px;max-width:4px;border-radius:2px;background:var(--line)}
.v-wave i.on{background:#5865f2}
.v-time{flex:none;min-width:34px;text-align:right;font-size:12px;font-weight:500;color:var(--soft);font-variant-numeric:tabular-nums}
.voice.err .v-time{color:#f23f42}
@media (max-width:600px){.msg{padding-right:16px}.embed.has-thumb{padding-right:96px}.section{flex-direction:column;gap:0}.topbar .sep,.topbar .topic{display:none}}
`

// ---------- Themes (Light / Dark / Midnight) ----------

const DEFAULT_THEME = 'dark' // 'light' | 'dark' | 'midnight' - viewers can switch, their choice is remembered
const THEMES = [
    ['light', 'Light'],
    ['dark', 'Dark'],
    ['midnight', 'Midnight'],
]
const THEME_BUTTONS = THEMES.map(
    ([id, label]) =>
        `<button type="button" role="radio" aria-checked="false" data-t="${id}" title="${label}" aria-label="${label}"><span class="sw sw-${id}"></span></button>`
).join('')

// Runs in <head> so the saved theme is applied before first paint (no flash). ?theme=light|dark|midnight also works.
const THEME_HEAD = `(function(){var t='${DEFAULT_THEME}',q='',s='';try{q=new URLSearchParams(location.search).get('theme')}catch(e){}try{s=localStorage.getItem('transcript-theme')}catch(e){}t=q||s||t;if(t!=='light'&&t!=='dark'&&t!=='midnight')t='${DEFAULT_THEME}';document.documentElement.setAttribute('data-theme',t)})();`

const THEME_SCRIPT = `
(function(){
  var btns=document.querySelectorAll('.themes button');
  function sync(){var t=document.documentElement.getAttribute('data-theme');for(var i=0;i<btns.length;i++){btns[i].setAttribute('aria-checked',btns[i].getAttribute('data-t')===t?'true':'false')}}
  sync();
  document.addEventListener('click',function(e){
    var b=e.target.closest('.themes button');if(!b)return;
    var n=b.getAttribute('data-t');
    document.documentElement.setAttribute('data-theme',n);
    try{localStorage.setItem('transcript-theme',n)}catch(x){}
    sync();
  });
})();
`

const LIGHTBOX_SCRIPT = `
(function(){
  var lb=document.getElementById('lb'),im=lb.querySelector('img'),ln=lb.querySelector('a');
  document.addEventListener('click',function(e){
    var t=e.target.closest('img.zoom');
    if(t){
      e.preventDefault();
      var orig=t.getAttribute('data-orig');
      im.src=t.currentSrc||t.src;
      if(orig){ln.href=orig;ln.style.display=''}else{ln.style.display='none'}
      lb.classList.add('on');
      return;
    }
    if(lb.classList.contains('on')&&!e.target.closest('#lb a')){lb.classList.remove('on')}
  });
  document.addEventListener('keydown',function(e){if(e.key==='Escape')lb.classList.remove('on')});
})();
`

const VOICE_SCRIPT = `
(function(){
  var current=null;
  function fmt(s){s=Math.max(0,Math.round(s||0));return Math.floor(s/60)+':'+('0'+(s%60)).slice(-2)}
  function parts(v){return{a:v.querySelector('audio'),t:v.querySelector('.v-time'),bars:v.querySelectorAll('.v-wave i')}}
  function total(v,a){return isFinite(a.duration)&&a.duration>0?a.duration:(parseFloat(v.getAttribute('data-dur'))||0)}
  function paint(v){
    var p=parts(v),d=total(v,p.a),k=d?Math.round(p.a.currentTime/d*p.bars.length):0;
    for(var i=0;i<p.bars.length;i++)p.bars[i].classList.toggle('on',i<k);
    p.t.textContent=fmt(p.a.currentTime>0&&!p.a.ended?p.a.currentTime:d);
  }
  function start(v){
    var a=parts(v).a;
    if(current&&current!==v)current.querySelector('audio').pause();
    a.play().catch(function(){v.classList.add('err');v.title='Audio unavailable'});
  }
  document.addEventListener('click',function(e){
    var v=e.target.closest('.voice');if(!v)return;
    var p=parts(v);
    if(e.target.closest('.v-btn')){
      if(p.a.paused)start(v);else p.a.pause();
    }else if(e.target.closest('.v-wave')){
      var r=e.target.closest('.v-wave').getBoundingClientRect();
      var ratio=Math.min(1,Math.max(0,(e.clientX-r.left)/r.width));
      var go=function(){p.a.currentTime=ratio*total(v,p.a);paint(v)};
      if(p.a.readyState>0)go();else p.a.addEventListener('loadedmetadata',go,{once:true});
      if(p.a.paused)start(v);
    }
  });
  function onAudio(e){
    var v=e.target.closest&&e.target.closest('.voice');if(!v)return;
    if(e.type==='play'){current=v;v.classList.add('playing')}
    else if(e.type==='pause'){v.classList.remove('playing')}
    else if(e.type==='ended'){v.classList.remove('playing');if(current===v)current=null;e.target.currentTime=0}
    else if(e.type==='error'){v.classList.add('err');v.title='Audio unavailable'}
    paint(v);
  }
  ['play','pause','ended','timeupdate','loadedmetadata','error'].forEach(function(n){document.addEventListener(n,onAudio,true)});
})();
`

// ---------- Main HTML builder ----------

async function renderTranscript({
    channel,
    ticket,
    closedById,
    note,
    collected,
    maxInlineBytes,
}) {
    const { messages, truncated, incomplete } = collected
    const res = makeResolvers(channel)
    const byId = new Map(messages.map((m) => [m.id, m]))

    const budget =
        maxInlineBytes ??
        (transcriptWorker?.url && transcriptWorker?.token
            ? INLINE_BUDGET_WORKER
            : INLINE_BUDGET_FILE)
    try {
        const media = await inlineAll(messages, budget)
        res.src = (u) => media.get(u) ?? u
    } catch (err) {
        console.error(
            '[transcript] media inlining failed, using remote media URLs:',
            err.message
        )
    }

    // Adapt Zeltux's Ticket model fields to the renderer's expectations.
    const typeLabel = ticket?.type
        ? ticket.type.charAt(0).toUpperCase() + ticket.type.slice(1) + ' Ticket'
        : 'Ticket'
    const ownerId = ticket?.userId ?? ticket?.owner_id ?? 'unknown'

    const parts = []
    let lastDay = null
    let lastAuthorId = null
    let lastTs = 0

    for (const message of messages) {
        const stamp = message.createdTimestamp
        const day = dayKey(stamp)
        if (day !== lastDay) {
            parts.push(
                `<div class="divider"><span>${esc(fmtDay(stamp))}</span></div>`
            )
            lastDay = day
            lastAuthorId = null
        }

        const info = authorInfo(message)
        const time = `<span class="time" title="${new Date(stamp).toISOString()}">${esc(fmtDate(stamp))}</span>`

        if (message.system) {
            parts.push(
                `<div class="msg sys head" id="m-${esc(message.id)}"><span class="sys-ico">${ARROW_ICON}</span><div class="content"><b>${esc(info.name)}</b> ${systemText(message, res)}${time}</div></div>`
            )
            lastAuthorId = null
            continue
        }

        const grouped =
            !message.reference?.messageId &&
            !commandOf(message) &&
            info.id === lastAuthorId &&
            stamp - lastTs < GROUP_WINDOW_MS
        lastAuthorId = info.id
        lastTs = stamp

        const body = renderMessageBody(message, res)
        if (grouped) {
            parts.push(
                `<div class="msg" id="m-${esc(message.id)}"><span class="ctime">${esc(fmtTime(stamp))}</span>${body}</div>`
            )
        } else {
            parts.push(
                `<div class="msg head" id="m-${esc(message.id)}">${renderReply(message, byId, res) || renderCommandHeader(message, res)}<div class="msg-body">${
                    info.avatar
                        ? `<img class="avatar" src="${esc(res.src(info.avatar))}" alt="" ${IMG_FALLBACK}>`
                        : '<div class="avatar"></div>'
                }<h3 class="msghead"><span class="uname"${info.color ? ` style="color:${info.color}"` : ''}>${esc(info.name)}</span>${info.bot ? '<span class="tag">App</span>' : ''}${time}</h3>${body}</div></div>`
            )
        }
    }

    const ownerName = res.user(ownerId)
    const closerName = closedById ? res.user(closedById) : 'Unknown'
    const infoLine = `Opened by ${esc(ownerName)} • Closed by ${esc(closerName)} • ${esc(fmtDate(Date.now()))} UTC • ${messages.length} message${messages.length === 1 ? '' : 's'}`

    const notices = []
    if (truncated)
        notices.push(
            `Only the most recent ${messages.length} messages are shown; earlier messages were omitted.`
        )
    if (incomplete)
        notices.push(
            'Some messages could not be loaded, so this transcript may be incomplete.'
        )

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark light">
<title>${esc(channel.name)} • transcript</title>
<style>${TRANSCRIPT_CSS}</style><script>${THEME_HEAD}</script></head>
<body>
<div class="topbar">${HASH_ICON}<span class="name">${esc(channel.name)}</span><span class="sep"></span><span class="topic">${esc(typeLabel)} • transcript</span><div class="themes" role="radiogroup" aria-label="Theme">${THEME_BUTTONS}</div></div>
<div class="chat">
<div class="welcome">
  <div class="icon">${HASH_ICON}</div>
  <h1>Welcome to #${esc(channel.name)}!</h1>
  <p>This is the start of the #${esc(channel.name)} ${esc(typeLabel.toLowerCase())}.</p>
  <div class="info">${infoLine}</div>
  ${note ? `<div class="info">Note: ${esc(note)}</div>` : ''}
  ${notices.map((n) => `<div class="notice">${esc(n)}</div>`).join('')}
</div>
${parts.join('\n') || '<div class="msg"><div class="content"><em class="muted">No messages.</em></div></div>'}
</div>
<div class="inputwrap"><div class="input">This is a read-only transcript of a closed ticket.</div></div>
<div id="lb"><img alt=""><a target="_blank" rel="noopener noreferrer">Open original</a></div>
<script>${THEME_SCRIPT}${LIGHTBOX_SCRIPT}${VOICE_SCRIPT}</script>
</body></html>`
}

/**
 * Build a self-contained Discord-style HTML transcript.
 * @param {object} opts
 * @param {import('discord.js').TextChannel} opts.channel
 * @param {object} opts.ticket - Zeltux Ticket document (mongoose lean)
 * @param {string} opts.closedById - Discord user id of the closer
 * @param {string} [opts.note] - Optional closing note
 * @returns {Promise<string>} HTML string
 */
async function buildTranscriptHtml({
    channel,
    ticket,
    closedById,
    note = null,
}) {
    const collected = await collectWithMeta(channel)
    return renderTranscript({ channel, ticket, closedById, note, collected })
}

// ---------- Cloudflare Worker upload ----------

/**
 * Upload the transcript HTML to the Cloudflare Worker and return the public URL.
 * Falls back to a Discord file attachment if the worker is not configured or fails.
 *
 * @param {object} opts
 * @param {import('discord.js').TextChannel} opts.channel
 * @param {object} opts.ticket
 * @param {string} opts.closedById
 * @param {string} [opts.note]
 * @returns {Promise<{ url: string|null, attachment: AttachmentBuilder|null, html: string, messages: object[] }>}
 */
async function uploadTranscript({ channel, ticket, closedById, note = null }) {
    const collected = await collectWithMeta(channel)
    const args = { channel, ticket, closedById, note, collected }
    let html = await renderTranscript(args)
    const filename = `ticket-${channel.name}.html`

    if (transcriptWorker?.url && transcriptWorker?.token) {
        try {
            const res = await fetch(transcriptWorker.url, {
                method: 'POST',
                headers: {
                    'Content-Type': 'text/html; charset=utf-8',
                    Authorization: `Bearer ${transcriptWorker.token}`,
                    'X-Ticket-Channel': channel.id,
                    'X-Ticket-Name': encodeURIComponent(channel.name),
                },
                body: html,
                signal: AbortSignal.timeout(30_000),
            })
            if (!res.ok) throw new Error(`worker responded ${res.status}`)
            const data = await res.json().catch(() => null)
            const url = data?.url ?? null
            if (!url) throw new Error('worker did not return a url')
            return { url, attachment: null, html, messages: collected.messages }
        } catch (err) {
            console.error(
                '[transcript] Worker upload failed, falling back to file attachment:',
                err.message
            )
        }
    }

    // File fallback must fit Discord's upload limit: shrink the inlined-media budget, then drop it entirely.
    for (const budget of [INLINE_BUDGET_FILE, 0]) {
        if (Buffer.byteLength(html) <= FILE_UPLOAD_LIMIT) break
        html = await renderTranscript({ ...args, maxInlineBytes: budget })
    }

    return {
        url: null,
        attachment: new AttachmentBuilder(Buffer.from(html, 'utf8'), {
            name: filename,
        }),
        html,
        messages: collected.messages,
    }
}

module.exports = {
    buildTranscriptHtml,
    uploadTranscript,
    collectTranscriptMessages,
    TRANSCRIPT_MAX_MESSAGES,
}
