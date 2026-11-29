// utils/embeds.js
// Components V2 message helpers (ContainerBuilder, TextDisplayBuilder,
// SectionBuilder, ThumbnailBuilder, SeparatorBuilder, MediaGalleryBuilder).
//
// Quick patterns:
//   const { replySuccess, replyError, replyInfo, replyWarn } = require('../../utils/embeds')
//   await replyError(interaction, 'That user is not in this server.')   // → "❌  That user is not in this server."
//   await replySuccess(interaction, 'Role added.')
//
// Rich patterns:
//   const { replyAction, COLORS } = require('../../utils/embeds')
//   await replyAction(interaction, {
//     title: '⚠️ Member warned',
//     description: `<@${user.id}> has been warned`,
//     color: 'warn',
//     fields: [{ name: 'Reason', value: reason }, { name: 'Moderator', value: `<@${interaction.user.id}>`, inline: true }],
//     thumbnailUrl: user.displayAvatarURL({ size: 128 }),
//     footerText: `User ID: ${user.id}`,
//     ephemeral: false,
//   })
//
// Every reply helper is state-aware: it replies, edits the deferred reply, or
// follows up — so an error path after deferReply() no longer throws
// "InteractionAlreadyReplied" and leaves the user with "thinking…" forever.

const {
    ContainerBuilder,
    TextDisplayBuilder,
    SectionBuilder,
    ThumbnailBuilder,
    SeparatorBuilder,
    SeparatorSpacingSize,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags,
} = require('discord.js')

// Semantic palette.
const COLORS = {
    success: 0x2ecc71, // emerald green
    warn: 0xf1c40f, // gold amber
    error: 0xe74c3c, // coral red
    info: 0x3498db, // ocean blue
    neutral: 0x95a5a6, // cool gray
    music: 0x9b59b6, // purple - music-specific
    boost: 0xff73fa, // pink - server boost
    brand: 0x8b5cf6, // violet - bot identity (help, guide, onboarding)
    level: 0x14b8a6, // teal - leveling
}

// Icon prepended to quick status replies (only when the text has no emoji already).
const ICONS = { success: '✅', warn: '⚠️', error: '❌', info: 'ℹ️' }

const colorHex = (c) =>
    typeof c === 'string' && COLORS[c] != null
        ? COLORS[c]
        : (COLORS[c] ?? c ?? COLORS.info)

const STARTS_WITH_EMOJI = /^\s*(?:\p{Extended_Pictographic}|<a?:\w+:\d+>)/u
const withIcon = (type, text) =>
    !text || STARTS_WITH_EMOJI.test(String(text))
        ? text
        : `${ICONS[type]}  ${text}`

// Progress bar renderer for text displays (music now-playing, stats, …): ▰▰▰▰▰▱▱▱
function progressBar(ratio, length = 20) {
    const filled = Math.round(
        Math.max(0, Math.min(1, Number(ratio) || 0)) * length
    )
    return '▰'.repeat(filled) + '▱'.repeat(length - filled)
}

// Format seconds as M:SS or H:MM:SS
function formatDuration(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0))
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = s % 60
    if (h > 0)
        return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
    return `${m}:${String(sec).padStart(2, '0')}`
}

// Text displays are capped at 4000 chars by Discord; clip instead of throwing.
const clip = (s, max = 3900) => {
    const str = String(s)
    return str.length > max ? `${str.slice(0, max - 1)}…` : str
}
const td = (content) => new TextDisplayBuilder().setContent(clip(content))
const divider = () =>
    new SeparatorBuilder()
        .setDivider(true)
        .setSpacing(SeparatorSpacingSize.Small)

/**
 * Build a Components V2 container.
 *
 * @param {object} opts
 * @param {string|number} [opts.color='info']  - semantic key or hex int
 * @param {string} [opts.title]                 - heading
 * @param {string} [opts.description]           - markdown body
 * @param {Array<{name:string,value:string,inline?:boolean}>} [opts.fields]
 * @param {string} [opts.thumbnailUrl]          - placed beside the title/description
 * @param {string} [opts.imageUrl]              - media gallery below fields (attachment:// works)
 * @param {string} [opts.footerText]            - small text at the bottom (omitted when not given)
 * @returns {{ containers: ContainerBuilder[], flags: number }}
 */
function buildContainer({
    color = 'info',
    title,
    description,
    fields = [],
    thumbnailUrl,
    imageUrl,
    footerText,
} = {}) {
    const container = new ContainerBuilder().setAccentColor(colorHex(color))

    // Header: title + description, with the thumbnail beside them when given.
    const headerParts = []
    if (title) headerParts.push(`### ${title}`)
    if (description) headerParts.push(String(description))
    const header = headerParts.join('\n')

    if (header && thumbnailUrl) {
        try {
            container.addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(td(header))
                    .setThumbnailAccessory(
                        new ThumbnailBuilder().setURL(thumbnailUrl)
                    )
            )
        } catch {
            container.addTextDisplayComponents(td(header))
        }
    } else if (header) {
        container.addTextDisplayComponents(td(header))
    }

    // Fields: short values sit beside their label; long or multi-line values go
    // under it. Inline fields pair up on one line separated by " · ".
    const usable = (fields || []).filter((f) => f && f.name)
    if (usable.length) {
        if (header) container.addSeparatorComponents(divider())
        const lines = []
        const inline = []
        const flush = () => {
            if (inline.length) lines.push(inline.splice(0).join('  ·  '))
        }
        for (const field of usable) {
            const raw =
                field.value == null || field.value === ''
                    ? '​'
                    : String(field.value)
            const empty = raw === '​'
            if (field.inline) {
                inline.push(
                    empty ? `**${field.name}**` : `**${field.name}:** ${raw}`
                )
                if (inline.length >= 3) flush()
                continue
            }
            flush()
            if (empty) lines.push(`**${field.name}**`)
            else if (raw.includes('\n') || raw.length > 60)
                lines.push(`**${field.name}**\n${raw}`)
            else lines.push(`**${field.name}:** ${raw}`)
        }
        flush()
        container.addTextDisplayComponents(td(lines.join('\n')))
    }

    if (imageUrl) {
        container.addMediaGalleryComponents(
            new MediaGalleryBuilder().addItems(
                new MediaGalleryItemBuilder().setURL(imageUrl)
            )
        )
    }

    if (footerText) container.addTextDisplayComponents(td(`-# ${footerText}`))

    return { containers: [container], flags: MessageFlags.IsComponentsV2 }
}

/**
 * Send a container in whatever way the interaction's state allows:
 * fresh → reply, deferred → editReply, already replied → followUp.
 */
// Mentions inside V2 text displays DO ping. Replies default to no pings;
// pass `allowedMentions` explicitly when a reply is meant to notify someone.
const NO_PINGS = Object.freeze({ parse: [] })

async function replyContainer(interaction, opts = {}) {
    const { ephemeral = true, allowedMentions = NO_PINGS, ...rest } = opts
    const { containers } = buildContainer(rest)
    const flags = ephemeral
        ? MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral
        : MessageFlags.IsComponentsV2

    if (interaction.deferred && !interaction.replied) {
        // Ephemerality was fixed at defer time; only the V2 flag applies here.
        return interaction.editReply({
            components: containers,
            flags: MessageFlags.IsComponentsV2,
            allowedMentions,
        })
    }
    if (interaction.replied) {
        return interaction.followUp({
            components: containers,
            flags,
            allowedMentions,
        })
    }
    try {
        return await interaction.reply({
            components: containers,
            flags,
            allowedMentions,
        })
    } catch (error) {
        // Some user-installed-app contexts reject ephemeral responses: retry
        // publicly once instead of leaving the command silent.
        if (!ephemeral || interaction.replied || interaction.deferred)
            throw error
        console.error(
            '[embeds] ephemeral reply failed, retrying publicly:',
            error?.message
        )
        try {
            return await interaction.reply({
                components: containers,
                flags: MessageFlags.IsComponentsV2,
                allowedMentions,
            })
        } catch {
            throw error
        }
    }
}

async function editReplyContainer(interaction, opts = {}) {
    // eslint-disable-next-line no-unused-vars
    const { ephemeral, allowedMentions = NO_PINGS, ...rest } = opts
    const { containers } = buildContainer(rest)
    return interaction.editReply({
        components: containers,
        flags: MessageFlags.IsComponentsV2,
        allowedMentions,
    })
}

// --- Quick one-liner patterns ---

const quick =
    (type) =>
    (interaction, message, opts = {}) =>
        replyContainer(interaction, {
            color: type,
            description: withIcon(type, message),
            ...opts,
        })

const replySuccess = quick('success')
const replyError = quick('error')
const replyWarn = quick('warn')
const replyInfo = quick('info')

// --- Rich patterns ---

const replyAction = (interaction, opts = {}) =>
    replyContainer(interaction, opts)
const editReplyAction = (interaction, opts = {}) =>
    editReplyContainer(interaction, opts)

module.exports = {
    COLORS,
    ICONS,
    buildContainer,
    replyContainer,
    editReplyContainer,
    replySuccess,
    replyError,
    replyWarn,
    replyInfo,
    replyAction,
    editReplyAction,
    progressBar,
    formatDuration,
    withIcon,
}
