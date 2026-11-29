const {
    SlashCommandBuilder,
    AttachmentBuilder,
    PermissionFlagsBits,
} = require('discord.js')
const { MemberData } = require('../../models/Level')
// canvasKit registers the Poppins / Bruno Ace fonts once and caches avatars.
const { createCanvas, loadImg, encodePNG } = require('../../utils/canvasKit')
const leveling = require('../../utils/leveling')
const { replyError } = require('../../utils/embeds')

const F_REGULAR = '"Poppins", "Segoe UI", Arial, sans-serif'
const F_MEDIUM = '"Poppins-Medium", "Poppins", "Segoe UI", Arial, sans-serif'
const F_NUMBER = '"Bruno Ace", "Poppins-Medium", "Segoe UI", Arial, sans-serif'

// Render at 2x so the card stays crisp when Discord scales it
const SCALE = 2
const W = 934
const H = 300

module.exports = {
    data: new SlashCommandBuilder()
        .setName('level')
        .setDescription('Check your level and XP.')
        .addUserOption((option) =>
            option.setName('user').setDescription('The user to check.')
        ),
    botPermissions: [PermissionFlagsBits.AttachFiles],

    async execute(interaction) {
        const guildData = await leveling.getLevelSettings(interaction.guild.id)
        if (!guildData.levelingEnabled) {
            return replyError(
                interaction,
                'Leveling is turned off in this server. An admin can enable it with `/leveladmin toggle on`.'
            )
        }

        const targetUser =
            interaction.options.getUser('user') || interaction.user
        if (targetUser.bot)
            return replyError(interaction, "Bots don't earn XP.")
        const doc = await MemberData.findOne({
            guildId: interaction.guild.id,
            userId: targetUser.id,
        }).lean()
        const statusTarget =
            interaction.options.getMember('user') || interaction.member

        if (!doc) {
            return replyError(
                interaction,
                `**${targetUser.username}** hasn't earned any XP yet — chat a bit to get started!`
            )
        }

        // Rendering + avatar download can pass Discord's 3s reply window.
        await interaction.deferReply()

        // Old data can hold more XP than the level needs (e.g. after an old
        // /leveladmin setlevel) — settle it so the card and rank are right.
        const settled = await leveling.settleLevel(doc, guildData)
        const memberData = { ...doc, level: settled.level, xp: settled.xp }

        const xpNeeded = this.calculateXpNeeded(memberData.level, guildData)
        const progress =
            xpNeeded > 0 ? Math.min(memberData.xp / xpNeeded, 1) : 0
        const xpLeft = Math.max(xpNeeded - memberData.xp, 0)

        // ── Accent colour (role colour, falls back to blurple) ──
        const baseHex =
            statusTarget?.displayHexColor &&
            statusTarget.displayHexColor !== '#000000'
                ? statusTarget.displayHexColor
                : '#5865F2'
        const accent = this.hexToRgba(baseHex, 1)
        const accentLight = this.mixHex(baseHex, 0.4) // lighter tint for gradients
        const accentSoft = this.hexToRgba(baseHex, 0.28)
        const accentFaint = this.hexToRgba(baseHex, 0)

        const canvas = createCanvas(W * SCALE, H * SCALE)
        const ctx = canvas.getContext('2d')
        ctx.scale(SCALE, SCALE)

        // ─────────────────────────────────────
        // BACKGROUND (rounded card, glow, dot grid)
        // ─────────────────────────────────────
        ctx.save()
        this.rr(ctx, 0, 0, W, H, 30)
        ctx.clip()

        const bg = ctx.createLinearGradient(0, 0, W, H)
        bg.addColorStop(0, '#0c1018')
        bg.addColorStop(1, '#151a24')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, W, H)

        // Top-right glow
        const glowA = ctx.createRadialGradient(W * 0.85, 0, 0, W * 0.85, 0, 460)
        glowA.addColorStop(0, accentSoft)
        glowA.addColorStop(1, accentFaint)
        ctx.fillStyle = glowA
        ctx.fillRect(0, 0, W, H)

        // Bottom-left glow behind the avatar
        const glowB = ctx.createRadialGradient(130, H, 0, 130, H, 340)
        glowB.addColorStop(0, this.hexToRgba(baseHex, 0.2))
        glowB.addColorStop(1, accentFaint)
        ctx.fillStyle = glowB
        ctx.fillRect(0, 0, W, H)

        // Subtle dot grid
        ctx.fillStyle = 'rgba(255, 255, 255, 0.035)'
        for (let x = 14; x < W; x += 22) {
            for (let y = 14; y < H; y += 22) {
                ctx.beginPath()
                ctx.arc(x, y, 1.1, 0, Math.PI * 2)
                ctx.fill()
            }
        }
        ctx.restore()

        // Card border
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)'
        ctx.lineWidth = 1.5
        this.rr(ctx, 0.75, 0.75, W - 1.5, H - 1.5, 30)
        ctx.stroke()

        // ─────────────────────────────────────
        // AVATAR
        // ─────────────────────────────────────
        const avatarSize = 168
        const avatarX = 46
        const avatarY = (H - avatarSize) / 2
        const cx = avatarX + avatarSize / 2
        const cy = avatarY + avatarSize / 2

        const avatar = await loadImg(
            targetUser.displayAvatarURL({ extension: 'png', size: 256 })
        )

        // Discord-style status badge geometry
        const statusR = 17
        const cutoutR = statusR + 6
        const dotX = cx + avatarSize * 0.355
        const dotY = cy + avatarSize * 0.355

        // Everything around the avatar is clipped with a circular hole where
        // the status badge sits, exactly like Discord's avatar cutout.
        ctx.save()
        ctx.beginPath()
        ctx.rect(0, 0, W, H)
        ctx.moveTo(dotX + cutoutR, dotY)
        ctx.arc(dotX, dotY, cutoutR, 0, Math.PI * 2)
        ctx.clip('evenodd')

        // Glowing gradient ring
        const ringGradient = ctx.createLinearGradient(
            avatarX,
            avatarY,
            avatarX + avatarSize,
            avatarY + avatarSize
        )
        ringGradient.addColorStop(0, accentLight)
        ringGradient.addColorStop(1, accent)

        ctx.save()
        ctx.shadowColor = this.hexToRgba(baseHex, 0.75)
        ctx.shadowBlur = 28
        ctx.beginPath()
        ctx.arc(cx, cy, avatarSize / 2 + 8, 0, Math.PI * 2)
        ctx.strokeStyle = ringGradient
        ctx.lineWidth = 5
        ctx.stroke()
        ctx.restore()

        // Dark gap between ring and avatar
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
            ctx.fillStyle = '#ffffff'
            ctx.font = `64px ${F_MEDIUM}`
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(targetUser.username[0].toUpperCase(), cx, cy + 3)
            ctx.textAlign = 'left'
            ctx.textBaseline = 'alphabetic'
        }
        ctx.restore()
        ctx.restore() // end cutout clip

        // Status badge, drawn like Discord's (online / idle / dnd / offline / streaming)
        const isStreaming = statusTarget?.presence?.activities?.some(
            (activity) => activity.type === 1
        )
        this.drawStatus(
            ctx,
            isStreaming ? 'streaming' : statusTarget?.presence?.status,
            dotX,
            dotY,
            statusR
        )

        // ─────────────────────────────────────
        // GLASS PANEL
        // ─────────────────────────────────────
        const panelX = 262
        const panelY = 26
        const panelW = W - panelX - 26
        const panelH = H - 52
        this.drawGlassPanel(ctx, panelX, panelY, panelW, panelH, 24)

        const padX = 30
        const textX = panelX + padX
        const innerW = panelW - padX * 2

        // ── Header: label + username ──
        ctx.textAlign = 'left'
        ctx.textBaseline = 'alphabetic'

        ctx.fillStyle = accentLight
        ctx.font = `13px ${F_MEDIUM}`
        ctx.fillText('LEVEL PROGRESS', textX, panelY + 42)

        // accent underline beneath label
        const underline = ctx.createLinearGradient(textX, 0, textX + 60, 0)
        underline.addColorStop(0, accentLight)
        underline.addColorStop(1, accent)
        ctx.fillStyle = underline
        this.rr(ctx, textX, panelY + 50, 46, 3, 2)
        ctx.fill()

        // Stat blocks (right side)
        const rank = await this.getLeaderboardRank(
            interaction.guild.id,
            memberData.level,
            memberData.xp
        )

        const statW = 104
        const statH = 66
        const statGap = 12
        const statY = panelY + 26
        const levelStatX = panelX + panelW - padX + 6 - statW
        const rankStatX = levelStatX - statGap - statW

        this.drawStat(ctx, rankStatX, statY, statW, statH, 'RANK', `#${rank}`, {
            value: '#ffffff',
            label: 'rgba(255, 255, 255, 0.5)',
            fill: 'rgba(255, 255, 255, 0.06)',
            border: 'rgba(255, 255, 255, 0.12)',
        })
        this.drawStat(
            ctx,
            levelStatX,
            statY,
            statW,
            statH,
            'LEVEL',
            `${memberData.level}`,
            {
                value: accentLight,
                label: this.hexToRgba(baseHex, 0.9),
                fill: this.hexToRgba(baseHex, 0.14),
                border: this.hexToRgba(baseHex, 0.45),
            }
        )

        // Username (truncated so it never hits the stat blocks)
        ctx.fillStyle = '#ffffff'
        ctx.font = `38px ${F_MEDIUM}`
        const nameMax = rankStatX - textX - 20
        ctx.fillText(
            this.fitText(ctx, targetUser.username, nameMax),
            textX,
            panelY + 104
        )

        // ── XP row ──
        const rowY = panelY + 158
        ctx.fillStyle = '#ffffff'
        ctx.font = `19px ${F_MEDIUM}`
        ctx.fillText(`${memberData.xp.toLocaleString('en-US')}`, textX, rowY)
        const xpWidth = ctx.measureText(
            `${memberData.xp.toLocaleString('en-US')}`
        ).width
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)'
        ctx.font = `15px ${F_REGULAR}`
        ctx.fillText(
            ` / ${xpNeeded.toLocaleString('en-US')} XP`,
            textX + xpWidth,
            rowY
        )

        ctx.textAlign = 'right'
        ctx.fillStyle = accentLight
        ctx.font = `20px ${F_NUMBER}`
        ctx.fillText(`${Math.floor(progress * 100)}%`, textX + innerW, rowY + 1)
        ctx.textAlign = 'left'

        // ── Progress bar ──
        const barX = textX
        const barY = rowY + 16
        const barW = innerW
        const barH = 24
        const barR = barH / 2

        // Track
        this.rr(ctx, barX, barY, barW, barH, barR)
        ctx.fillStyle = 'rgba(255, 255, 255, 0.07)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)'
        ctx.lineWidth = 1
        ctx.stroke()

        if (progress > 0) {
            const fillW = Math.max(barH, progress * barW)

            const fillGradient = ctx.createLinearGradient(
                barX,
                0,
                barX + fillW,
                0
            )
            fillGradient.addColorStop(0, accent)
            fillGradient.addColorStop(1, accentLight)

            // Glow + fill (no clip, so the glow is actually visible)
            ctx.save()
            ctx.shadowColor = this.hexToRgba(baseHex, 0.7)
            ctx.shadowBlur = 16
            this.rr(ctx, barX, barY, fillW, barH, barR)
            ctx.fillStyle = fillGradient
            ctx.fill()
            ctx.restore()

            // Glossy highlight clipped to the fill
            ctx.save()
            this.rr(ctx, barX, barY, fillW, barH, barR)
            ctx.clip()
            const gloss = ctx.createLinearGradient(0, barY, 0, barY + barH)
            gloss.addColorStop(0, 'rgba(255, 255, 255, 0.28)')
            gloss.addColorStop(0.5, 'rgba(255, 255, 255, 0.04)')
            gloss.addColorStop(1, 'rgba(255, 255, 255, 0)')
            ctx.fillStyle = gloss
            ctx.fillRect(barX, barY, fillW, barH)
            ctx.restore()

            // Glowing knob at the end of the fill
            ctx.save()
            ctx.shadowColor = '#ffffff'
            ctx.shadowBlur = 10
            ctx.beginPath()
            ctx.arc(barX + fillW - barR, barY + barR, 4.5, 0, Math.PI * 2)
            ctx.fillStyle = '#ffffff'
            ctx.fill()
            ctx.restore()
        }

        // Hint under the bar
        ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
        ctx.font = `13px ${F_REGULAR}`
        ctx.fillText(
            `${xpLeft.toLocaleString('en-US')} XP to level ${memberData.level + 1}`,
            textX,
            barY + barH + 22
        )

        const attachment = new AttachmentBuilder(await encodePNG(canvas), {
            name: 'level.png',
        })
        await interaction.editReply({ files: [attachment] })
    },

    // ─────────────────────────────────────────
    // HELPERS
    // ─────────────────────────────────────────

    calculateXpNeeded(level, guildData) {
        return leveling.xpForLevel(level, guildData)
    },

    // Builds a rounded-rect path (does NOT clip, so shadows/glows still render)
    rr(ctx, x, y, w, h, r) {
        ctx.beginPath()
        ctx.roundRect(x, y, w, h, r)
        return ctx
    },

    drawGlassPanel(ctx, x, y, w, h, radius) {
        ctx.save()
        this.rr(ctx, x, y, w, h, radius)

        const glass = ctx.createLinearGradient(x, y, x, y + h)
        glass.addColorStop(0, 'rgba(255, 255, 255, 0.075)')
        glass.addColorStop(1, 'rgba(255, 255, 255, 0.02)')
        ctx.fillStyle = glass
        ctx.fill()

        ctx.strokeStyle = 'rgba(255, 255, 255, 0.11)'
        ctx.lineWidth = 1
        ctx.stroke()

        // Top edge highlight
        const edge = ctx.createLinearGradient(x, 0, x + w, 0)
        edge.addColorStop(0, 'rgba(255, 255, 255, 0)')
        edge.addColorStop(0.5, 'rgba(255, 255, 255, 0.3)')
        edge.addColorStop(1, 'rgba(255, 255, 255, 0)')
        ctx.fillStyle = edge
        ctx.fillRect(x + radius, y, w - radius * 2, 1)
        ctx.restore()
    },

    // Two-line stat block: small label on top, big number below
    drawStat(ctx, x, y, w, h, label, value, colors) {
        ctx.save()
        this.rr(ctx, x, y, w, h, 16)
        ctx.fillStyle = colors.fill
        ctx.fill()
        ctx.strokeStyle = colors.border
        ctx.lineWidth = 1
        ctx.stroke()

        ctx.textAlign = 'center'
        ctx.textBaseline = 'alphabetic'

        ctx.fillStyle = colors.label
        ctx.font = `11px ${F_MEDIUM}`
        ctx.fillText(label, x + w / 2, y + 21)

        // Shrink long values (e.g. #1234, level 1000) to fit
        let size = 28
        ctx.font = `${size}px ${F_NUMBER}`
        while (ctx.measureText(value).width > w - 20 && size > 14) {
            size -= 1
            ctx.font = `${size}px ${F_NUMBER}`
        }
        ctx.fillStyle = colors.value
        ctx.fillText(value, x + w / 2, y + h - 15)
        ctx.restore()
    },

    fitText(ctx, text, maxWidth) {
        if (ctx.measureText(text).width <= maxWidth) return text
        let truncated = text
        while (
            truncated.length > 1 &&
            ctx.measureText(truncated + '…').width > maxWidth
        ) {
            truncated = truncated.slice(0, -1)
        }
        return truncated + '…'
    },

    hexToRgba(hex, alpha) {
        const [r, g, b] = this.hexToRgb(hex)
        return `rgba(${r}, ${g}, ${b}, ${alpha})`
    },

    hexToRgb(hex) {
        const clean = hex.replace('#', '')
        const full =
            clean.length === 3
                ? clean
                      .split('')
                      .map((c) => c + c)
                      .join('')
                : clean
        const n = parseInt(full, 16)
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    },

    // Mix a colour towards white by `amount` (0–1) for lighter tints
    mixHex(hex, amount) {
        const [r, g, b] = this.hexToRgb(hex)
        const mix = (c) => Math.round(c + (255 - c) * amount)
        return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`
    },

    // Draws Discord's real status icons. Shapes that Discord cuts out
    // (moon bite, DND bar, offline centre, stream triangle) are true holes
    // made with the even-odd fill rule, so the card background shows through.
    drawStatus(ctx, status, x, y, r) {
        const colors = {
            online: '#23A55A',
            idle: '#F0B232',
            dnd: '#F23F43',
            offline: '#80848E',
            streaming: '#593695',
        }
        const key = colors[status] ? status : 'offline'

        ctx.save()
        ctx.translate(x, y)
        ctx.fillStyle = colors[key]

        // Base circle sub-path
        const circle = (radius, cx = 0, cy = 0) => {
            ctx.moveTo(cx + radius, cy)
            ctx.arc(cx, cy, radius, 0, Math.PI * 2)
        }

        ctx.beginPath()

        switch (key) {
            case 'online':
                circle(r)
                ctx.fill()
                break

            case 'idle': {
                // Crescent moon: circle minus an offset circle, clipped to the badge
                ctx.save()
                ctx.beginPath()
                circle(r)
                ctx.clip()
                ctx.beginPath()
                circle(r)
                circle(r * 0.62, -r * 0.36, -r * 0.36)
                ctx.fill('evenodd')
                ctx.restore()
                break
            }

            case 'dnd':
                // Red circle with a horizontal bar cut out
                circle(r)
                ctx.roundRect(
                    -r * 0.58,
                    -r * 0.17,
                    r * 1.16,
                    r * 0.34,
                    r * 0.17
                )
                ctx.fill('evenodd')
                break

            case 'streaming':
                // Purple circle with a play triangle cut out
                circle(r)
                ctx.moveTo(-r * 0.28, -r * 0.44)
                ctx.lineTo(-r * 0.28, r * 0.44)
                ctx.lineTo(r * 0.48, 0)
                ctx.closePath()
                ctx.fill('evenodd')
                break

            case 'offline':
            default:
                // Grey ring with a hollow centre
                circle(r)
                circle(r * 0.5)
                ctx.fill('evenodd')
                break
        }

        ctx.restore()
    },

    // Counts members ahead of you instead of loading the whole leaderboard
    async getLeaderboardRank(guildId, level, xp) {
        const ahead = await MemberData.countDocuments({
            guildId,
            $or: [{ level: { $gt: level } }, { level, xp: { $gt: xp } }],
        })
        return ahead + 1
    },
}
