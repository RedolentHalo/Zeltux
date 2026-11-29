const {
    Events,
    AttachmentBuilder,
    MessageFlags,
    PermissionFlagsBits,
} = require('discord.js')
const path = require('path')
const fs = require('fs')
// canvasKit registers the fonts once and caches avatars + the background.
const {
    createCanvas,
    loadImg,
    loadLocalScaled,
    encodeJPEG,
} = require('../utils/canvasKit')
const { buildContainer } = require('../utils/embeds')
const Welcome = require('../models/welcome')
const AutoRole = require('../models/AutoRoles')
const {
    isVerifyEnabled,
    getVerifySettings,
} = require('../functions/verifyService')

function getOrdinalSuffix(number) {
    const lastDigit = number % 10
    const lastTwoDigits = number % 100

    if (lastTwoDigits >= 11 && lastTwoDigits <= 13) {
        return 'th'
    }

    switch (lastDigit) {
        case 1:
            return 'st'
        case 2:
            return 'nd'
        case 3:
            return 'rd'
        default:
            return 'th'
    }
}

const VIBRANT_RING_COLORS = [
    '#FF3B6B',
    '#FF8A3D',
    '#FFD23F',
    '#3DDC97',
    '#3BC9F8',
    '#7B5CFF',
    '#FF4DD8',
    '#22D3EE',
]

function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '')
    const bigint = parseInt(
        clean.length === 3
            ? clean
                  .split('')
                  .map((c) => c + c)
                  .join('')
            : clean,
        16
    )
    const r = (bigint >> 16) & 255
    const g = (bigint >> 8) & 255
    const b = bigint & 255
    return `rgba(${r}, ${g}, ${b}, ${alpha})`
}

function roundRect(ctx, x, y, width, height, radius) {
    const r = x + width
    const b = y + height
    ctx.beginPath()
    ctx.moveTo(x + radius, y)
    ctx.lineTo(r - radius, y)
    ctx.quadraticCurveTo(r, y, r, y + radius)
    ctx.lineTo(r, b - radius)
    ctx.quadraticCurveTo(r, b, r - radius, b)
    ctx.lineTo(x + radius, b)
    ctx.quadraticCurveTo(x, b, x, b - radius)
    ctx.lineTo(x, y + radius)
    ctx.quadraticCurveTo(x, y, x + radius, y)
    ctx.closePath()
}

module.exports = {
    name: Events.GuildMemberAdd,
    async execute(member) {
        // Fixes vs the old version: the early `return` when the welcome
        // system was disabled also killed autorole assignment and the
        // verification DM. Each concern now runs independently, and a crash
        // in one (e.g. canvas rendering) cannot take down the others.
        try {
            await sendWelcomeCard(member).catch((error) =>
                console.error('[welcome] card failed:', error.message)
            )
        } catch (error) {
            console.error('[welcome] settings lookup failed:', error.message)
        }

        await assignAutoRoles(member).catch((error) =>
            console.error('[autorole] lookup failed:', error.message)
        )

        await sendVerifyWelcome(member).catch((error) =>
            console.error('[verify] welcome DM failed:', error.message)
        )
    },
}

// ------------------------------------------------------------ welcome card

// `options.deliver(payload)` replaces the channel post (used by /welcome test
// to show the real card privately); `options.welcomeData` skips the DB read.
async function sendWelcomeCard(member, options = {}) {
    const welcomeData =
        options.welcomeData ??
        (await Welcome.findOne({ serverId: member.guild.id }).lean())

    if (
        !options.deliver &&
        (!welcomeData || !welcomeData.enabled || !welcomeData.channelId)
    )
        return

    // Don't render a 1920×1080 card for a channel we can't post in.
    const welcomeChannel = member.guild.channels.cache.get(
        welcomeData?.channelId
    )
    const me = member.guild.members.me
    if (
        !options.deliver &&
        (!welcomeChannel?.isTextBased?.() ||
            !welcomeChannel
                .permissionsFor(me)
                ?.has([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.AttachFiles,
                ]))
    ) {
        return
    }

    const canvasWidth = 1920
    const canvasHeight = 1080
    const canvas = createCanvas(canvasWidth, canvasHeight)
    const ctx = canvas.getContext('2d')

    // --- Dark gradient background (generated, works even if image missing) ---
    const bgGradient = ctx.createLinearGradient(0, 0, canvasWidth, canvasHeight)
    bgGradient.addColorStop(0, '#0d1117')
    bgGradient.addColorStop(1, '#161b22')
    ctx.fillStyle = bgGradient
    ctx.fillRect(0, 0, canvasWidth, canvasHeight)

    // Optional: load welcome-background.png and overlay dark gradient on top
    const bgPath = path.join(__dirname, '../utils/welcome-background.png')
    if (fs.existsSync(bgPath)) {
        try {
            // Decoded + scaled once, then reused for every join.
            const bgImage = await loadLocalScaled(
                'welcome-background.png',
                canvasWidth,
                canvasHeight
            )
            ctx.drawImage(bgImage, 0, 0)

            // Overlay a dark gradient so the modern look is preserved
            const overlay = ctx.createLinearGradient(
                0,
                0,
                canvasWidth,
                canvasHeight
            )
            overlay.addColorStop(0, 'rgba(13, 17, 23, 0.86)')
            overlay.addColorStop(1, 'rgba(22, 27, 34, 0.92)')
            ctx.fillStyle = overlay
            ctx.fillRect(0, 0, canvasWidth, canvasHeight)
        } catch (error) {
            console.error(`Failed to load welcome background: ${error.message}`)
        }
    }

    // --- Random vibrant ring color ---
    const ringColor =
        VIBRANT_RING_COLORS[
            Math.floor(Math.random() * VIBRANT_RING_COLORS.length)
        ]

    // Radial accent glow in the ring color (top right)
    const accentGlow = ctx.createRadialGradient(
        canvasWidth * 0.82,
        canvasHeight * 0.2,
        0,
        canvasWidth * 0.82,
        canvasHeight * 0.2,
        800
    )
    accentGlow.addColorStop(0, hexToRgba(ringColor, 0.22))
    accentGlow.addColorStop(1, hexToRgba(ringColor, 0.0))
    ctx.fillStyle = accentGlow
    ctx.fillRect(0, 0, canvasWidth, canvasHeight)

    // --- Avatar with glassmorphic glowing ring ---
    const avatarUrl = member.user.displayAvatarURL({
        format: 'webp',
        size: 512,
    })
    const centerX = canvasWidth / 2
    const centerY = 410
    const radius = 220

    try {
        const avatar = await loadImg(avatarUrl) // cached
        if (!avatar) throw new Error('avatar unavailable')

        // Outer glow ring
        ctx.save()
        ctx.shadowColor = ringColor
        ctx.shadowBlur = 60
        ctx.beginPath()
        ctx.arc(centerX, centerY, radius + 16, 0, Math.PI * 2)
        ctx.strokeStyle = ringColor
        ctx.lineWidth = 6
        ctx.stroke()
        ctx.restore()

        // Glassmorphic backing ring (semi-transparent glass panel effect)
        ctx.save()
        ctx.beginPath()
        ctx.arc(centerX, centerY, radius + 6, 0, Math.PI * 2)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
        ctx.lineWidth = 2
        ctx.stroke()
        ctx.restore()

        // Dark backing for the avatar
        ctx.beginPath()
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2)
        ctx.fillStyle = '#0d1117'
        ctx.fill()

        // Clipped avatar
        ctx.save()
        ctx.beginPath()
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2)
        ctx.closePath()
        ctx.clip()
        ctx.drawImage(
            avatar,
            centerX - radius,
            centerY - radius,
            radius * 2,
            radius * 2
        )
        ctx.restore()
    } catch (error) {
        console.error(`Failed to load avatar: ${error.message}`)
    }

    const memberCount = member.guild.memberCount
    const ordinalSuffix = getOrdinalSuffix(memberCount)

    let description = welcomeData.description || 'Welcome {member} to {server}'

    description = description
        .replace(/{member}/g, member.user)
        .replace(/{server}/g, member.guild.name)
        .replace(/{serverid}/g, member.guild.id)
        .replace(/{userid}/g, member.user.id)
        .replace(/{joindate}/g, `<t:${Math.floor(member.joinedAt / 1000)}:F>`)
        .replace(
            /{accountage}/g,
            `<t:${Math.floor(member.user.createdAt / 1000)}:R>`
        )
        .replace(/{membercount}/g, memberCount)
        .replace(
            /{serverage}/g,
            `<t:${Math.floor(member.guild.createdAt / 1000)}:R>`
        )

    // --- "Welcome" headline in Bruno Ace ---
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.85)'
    ctx.shadowBlur = 20
    ctx.font = 'bold 140px "Bruno Ace"'
    const textGradient = ctx.createLinearGradient(0, 0, canvasWidth, 0)
    textGradient.addColorStop(0, hexToRgba(ringColor, 1))
    textGradient.addColorStop(1, '#ffffff')
    ctx.fillStyle = textGradient
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('Welcome', canvasWidth / 2, 760)
    ctx.restore()

    // --- Username in Poppins ---
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)'
    ctx.shadowBlur = 12
    ctx.font = '90px "Poppins"'
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    // Truncate username if it would overflow
    const maxUsernameWidth = canvasWidth - 240
    let usernameText = member.user.username
    if (ctx.measureText(usernameText).width > maxUsernameWidth) {
        while (
            usernameText.length > 1 &&
            ctx.measureText(usernameText + '…').width > maxUsernameWidth
        ) {
            usernameText = usernameText.slice(0, -1)
        }
        usernameText += '…'
    }
    ctx.fillText(usernameText, canvasWidth / 2, 880)
    ctx.restore()

    // --- Member count pill badge ---
    const badgeText = `You are the ${memberCount}${ordinalSuffix} member!`
    ctx.font = '500 44px "Poppins-Medium"'
    const badgePaddingX = 48
    const badgePaddingY = 22
    const badgeTextWidth = ctx.measureText(badgeText).width
    const badgeW = badgeTextWidth + badgePaddingX * 2
    const badgeH = 44 + badgePaddingY * 2
    const badgeX = (canvasWidth - badgeW) / 2
    const badgeY = 970

    ctx.save()
    roundRect(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
    ctx.fill()
    ctx.strokeStyle = hexToRgba(ringColor, 0.55)
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()

    ctx.save()
    ctx.shadowColor = hexToRgba(ringColor, 0.6)
    ctx.shadowBlur = 18
    ctx.font = '500 44px "Poppins-Medium"'
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(badgeText, canvasWidth / 2, badgeY + badgeH / 2 + 2)
    ctx.restore()

    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'

    // Opaque full-bleed card → JPEG: much smaller upload, encoded off the event loop.
    const attachment = new AttachmentBuilder(await encodeJPEG(canvas, 92), {
        name: 'welcome.jpg',
    })

    const accent = parseInt(String(ringColor).replace('#', '').slice(0, 6), 16)
    const { containers } = buildContainer({
        color: Number.isFinite(accent) ? accent : 'brand',
        description,
        imageUrl: 'attachment://welcome.jpg',
    })
    const payload = {
        components: containers,
        files: [attachment],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { users: [member.id], roles: [] },
    }
    if (options.deliver) return options.deliver(payload)
    await welcomeChannel
        .send(payload)
        .catch((error) =>
            console.error('[welcome] failed to send card:', error.message)
        )
}

// ------------------------------------------------------------ autoroles

async function assignAutoRoles(member) {
    const autoRole = await AutoRole.findOne({
        serverId: member.guild.id,
    }).lean()
    if (!autoRole?.roleIds?.length) return

    const me = member.guild.members.me
    if (!me?.permissions.has(PermissionFlagsBits.ManageRoles)) return
    // Only roles that still exist and sit below the bot; one API call total.
    const roles = autoRole.roleIds
        .map((id) => member.guild.roles.cache.get(id))
        .filter(
            (r) => r && !r.managed && me.roles.highest.comparePositionTo(r) > 0
        )
    if (!roles.length) return
    await member.roles
        .add(roles, 'Auto role')
        .catch((error) =>
            console.error('[autorole] failed to assign roles:', error.message)
        )
}

// ------------------------------------------------------------ verify DM

// Consolidated from events/ported/guildMemberAddVerify.js: tells brand-new
// members where to press the Verify button when verification is enabled.
async function sendVerifyWelcome(member) {
    if (member.user.bot) return
    if (!(await isVerifyEnabled(member.guild.id))) return
    const v = await getVerifySettings(member.guild.id)
    if (!v?.channelId) return

    await member
        .send(
            `Welcome to **${member.guild.name}**. Press the **Verify** button in <#${v.channelId}> to unlock the rest of the server. You will be asked to solve a short captcha image.`
        )
        .catch(() => {
            // DMs closed — the user will see the verify channel panel in the server.
        })
}

module.exports.sendWelcomeCard = sendWelcomeCard
