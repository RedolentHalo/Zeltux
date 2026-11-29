const { SlashCommandBuilder, AttachmentBuilder } = require('discord.js')
const { MemberData } = require('../../models/Level')
// canvasKit registers the Poppins / Bruno Ace fonts once and caches avatars.
const kit = require('../../utils/canvasKit')
const { createCanvas } = kit
const leveling = require('../../utils/leveling')
const { replyError } = require('../../utils/embeds')

// ─────────────────────────────────────────────
// FONTS (registered once, with safe fallbacks)
// ─────────────────────────────────────────────

const F_REGULAR = '"Poppins", "Segoe UI", Arial, sans-serif'
const F_MEDIUM = '"Poppins-Medium", "Poppins", "Segoe UI", Arial, sans-serif'
const F_NUMBER = '"Bruno Ace", "Poppins-Medium", "Segoe UI", Arial, sans-serif'

// Render at 2x so the image stays crisp when Discord scales it
const SCALE = 2
const W = 934
const BASE = '#5865F2'

const MEDALS = {
    1: { from: '#FFE27A', to: '#F5B301', text: '#3b2a00', tint: '#FFD23F' },
    2: { from: '#F1F4F9', to: '#A5AFBF', text: '#2a303b', tint: '#C7D0DE' },
    3: { from: '#F0B184', to: '#B8691F', text: '#3a1f08', tint: '#E08A45' },
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('leaderboard')
        .setDescription('View the server leaderboard based on levels and XP.'),

    async execute(interaction) {
        const guildData = await leveling.getLevelSettings(interaction.guild.id)
        if (!guildData.levelingEnabled) {
            return replyError(
                interaction,
                'Leveling is turned off in this server. An admin can enable it with `/leveladmin toggle on`.'
            )
        }

        // Only the top 10 are drawn — don't load the whole server's rows for that.
        const [topMembers, totalRanked] = await Promise.all([
            MemberData.find({ guildId: interaction.guild.id })
                .sort({ level: -1, xp: -1 })
                .limit(10)
                .lean(),
            MemberData.countDocuments({ guildId: interaction.guild.id }),
        ])
        const leaderboard = { length: totalRanked }

        if (topMembers.length === 0) {
            return replyError(
                interaction,
                'Nobody has earned XP yet — start chatting to claim the #1 spot!'
            )
        }

        // Loading 10 avatars can take longer than Discord's 3s limit
        await interaction.deferReply()

        // Make sure members are cached so names/avatars/role colours resolve
        try {
            await interaction.guild.members.fetch({
                user: topMembers.map((m) => m.userId),
            })
        } catch (error) {
            console.error(`Failed to fetch members: ${error.message}`)
        }

        // Resolve users + avatars in parallel
        const entries = await Promise.all(
            topMembers.map(async (data) => {
                const member = interaction.guild.members.cache.get(data.userId)
                const user =
                    member?.user ||
                    (await interaction.client.users
                        .fetch(data.userId)
                        .catch(() => null))
                const avatar = user
                    ? await this.loadImg(
                          user.displayAvatarURL({ extension: 'png', size: 128 })
                      )
                    : null
                const color =
                    member?.displayHexColor &&
                    member.displayHexColor !== '#000000'
                        ? member.displayHexColor
                        : BASE
                return { data, user, avatar, color }
            })
        )

        const guildIcon = interaction.guild.iconURL()
            ? await this.loadImg(
                  interaction.guild.iconURL({ extension: 'png', size: 128 })
              )
            : null

        // ── Canvas ──
        const headerHeight = 130
        const rowHeight = 86
        const footerHeight = 52
        const H = headerHeight + entries.length * rowHeight + footerHeight

        const canvas = createCanvas(W * SCALE, H * SCALE)
        const ctx = canvas.getContext('2d')
        ctx.scale(SCALE, SCALE)

        // ─────────────────────────────────────
        // BACKGROUND
        // ─────────────────────────────────────
        ctx.save()
        this.rr(ctx, 0, 0, W, H, 30)
        ctx.clip()

        const bg = ctx.createLinearGradient(0, 0, W, H)
        bg.addColorStop(0, '#0c1018')
        bg.addColorStop(1, '#151a24')
        ctx.fillStyle = bg
        ctx.fillRect(0, 0, W, H)

        const glowA = ctx.createRadialGradient(W * 0.85, 0, 0, W * 0.85, 0, 520)
        glowA.addColorStop(0, 'rgba(88, 101, 242, 0.28)')
        glowA.addColorStop(1, 'rgba(88, 101, 242, 0)')
        ctx.fillStyle = glowA
        ctx.fillRect(0, 0, W, H)

        const glowB = ctx.createRadialGradient(0, H, 0, 0, H, 420)
        glowB.addColorStop(0, 'rgba(160, 100, 255, 0.14)')
        glowB.addColorStop(1, 'rgba(160, 100, 255, 0)')
        ctx.fillStyle = glowB
        ctx.fillRect(0, 0, W, H)

        // Subtle dot grid
        ctx.fillStyle = 'rgba(255, 255, 255, 0.03)'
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
        // HEADER
        // ─────────────────────────────────────
        const headerCenterY = headerHeight / 2
        const iconSize = 68
        const iconX = 38
        const iconY = headerCenterY - iconSize / 2
        let textStartX = iconX

        if (guildIcon) {
            const ringGrad = ctx.createLinearGradient(
                iconX,
                iconY,
                iconX + iconSize,
                iconY + iconSize
            )
            ringGrad.addColorStop(0, '#8A95FF')
            ringGrad.addColorStop(1, '#B06BFF')

            ctx.save()
            ctx.shadowColor = 'rgba(138, 149, 255, 0.6)'
            ctx.shadowBlur = 22
            ctx.beginPath()
            ctx.arc(
                iconX + iconSize / 2,
                iconY + iconSize / 2,
                iconSize / 2 + 5,
                0,
                Math.PI * 2
            )
            ctx.strokeStyle = ringGrad
            ctx.lineWidth = 3.5
            ctx.stroke()
            ctx.restore()

            ctx.save()
            ctx.beginPath()
            ctx.arc(
                iconX + iconSize / 2,
                iconY + iconSize / 2,
                iconSize / 2,
                0,
                Math.PI * 2
            )
            ctx.clip()
            ctx.drawImage(guildIcon, iconX, iconY, iconSize, iconSize)
            ctx.restore()

            textStartX = iconX + iconSize + 26
        }

        // Title
        ctx.textAlign = 'left'
        ctx.textBaseline = 'alphabetic'
        ctx.font = `42px ${F_NUMBER}`
        const titleW = ctx.measureText('LEADERBOARD').width
        const titleGrad = ctx.createLinearGradient(
            textStartX,
            0,
            textStartX + titleW,
            0
        )
        titleGrad.addColorStop(0, '#ffffff')
        titleGrad.addColorStop(1, '#B9C2FF')
        ctx.fillStyle = titleGrad
        ctx.fillText('LEADERBOARD', textStartX, headerCenterY + 2)

        // Guild name
        ctx.fillStyle = 'rgba(255, 255, 255, 0.6)'
        ctx.font = `18px ${F_MEDIUM}`
        ctx.fillText(
            this.fitText(ctx, interaction.guild.name, W - textStartX - 200),
            textStartX,
            headerCenterY + 32
        )

        // "TOP N" pill
        const pillW = 112
        const pillH = 38
        const pillX = W - 38 - pillW
        const pillY = headerCenterY - pillH / 2
        this.rr(ctx, pillX, pillY, pillW, pillH, pillH / 2)
        ctx.fillStyle = 'rgba(120, 133, 255, 0.16)'
        ctx.fill()
        ctx.strokeStyle = 'rgba(138, 149, 255, 0.45)'
        ctx.lineWidth = 1
        ctx.stroke()
        ctx.fillStyle = '#B5BEFF'
        ctx.font = `16px ${F_NUMBER}`
        ctx.textAlign = 'center'
        ctx.fillText(`TOP ${entries.length}`, pillX + pillW / 2, pillY + 25)
        ctx.textAlign = 'left'

        // Header separator (fades at both ends)
        const sep = ctx.createLinearGradient(28, 0, W - 28, 0)
        sep.addColorStop(0, 'rgba(255, 255, 255, 0)')
        sep.addColorStop(0.5, 'rgba(255, 255, 255, 0.16)')
        sep.addColorStop(1, 'rgba(255, 255, 255, 0)')
        ctx.fillStyle = sep
        ctx.fillRect(28, headerHeight, W - 56, 1)

        // ─────────────────────────────────────
        // ROWS
        // ─────────────────────────────────────
        for (let index = 0; index < entries.length; index++) {
            const { data: member, user, avatar, color } = entries[index]
            const rank = index + 1
            const medal = MEDALS[rank]
            const rowY = headerHeight + index * rowHeight
            const cardX = 24
            const cardY = rowY + 6
            const cardW = W - 48
            const cardH = rowHeight - 12
            const centerY = cardY + cardH / 2
            const displayName = user?.username || 'Unknown User'

            // Row card
            this.rr(ctx, cardX, cardY, cardW, cardH, 20)
            ctx.fillStyle = 'rgba(255, 255, 255, 0.04)'
            ctx.fill()

            if (medal) {
                // Soft medal-coloured wash fading to the right
                ctx.save()
                this.rr(ctx, cardX, cardY, cardW, cardH, 20)
                ctx.clip()
                const wash = ctx.createLinearGradient(
                    cardX,
                    0,
                    cardX + cardW,
                    0
                )
                wash.addColorStop(0, this.hexToRgba(medal.tint, 0.2))
                wash.addColorStop(0.6, this.hexToRgba(medal.tint, 0.04))
                wash.addColorStop(1, this.hexToRgba(medal.tint, 0))
                ctx.fillStyle = wash
                ctx.fillRect(cardX, cardY, cardW, cardH)

                // Left edge accent bar
                ctx.fillStyle = medal.tint
                ctx.fillRect(cardX, cardY, 5, cardH)
                ctx.restore()
            }

            this.rr(ctx, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 20)
            ctx.strokeStyle = medal
                ? this.hexToRgba(medal.tint, 0.28)
                : 'rgba(255, 255, 255, 0.06)'
            ctx.lineWidth = 1
            ctx.stroke()

            // ── Rank badge ──
            const badgeX = cardX + 52
            const badgeR = 22

            if (medal) {
                const medalGrad = ctx.createLinearGradient(
                    badgeX,
                    centerY - badgeR,
                    badgeX,
                    centerY + badgeR
                )
                medalGrad.addColorStop(0, medal.from)
                medalGrad.addColorStop(1, medal.to)

                ctx.save()
                ctx.shadowColor = this.hexToRgba(medal.tint, 0.6)
                ctx.shadowBlur = 16
                ctx.beginPath()
                ctx.arc(badgeX, centerY, badgeR, 0, Math.PI * 2)
                ctx.fillStyle = medalGrad
                ctx.fill()
                ctx.restore()

                // inner ring for a "coin" look
                ctx.beginPath()
                ctx.arc(badgeX, centerY, badgeR - 4, 0, Math.PI * 2)
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)'
                ctx.lineWidth = 1.5
                ctx.stroke()
            } else {
                ctx.beginPath()
                ctx.arc(badgeX, centerY, badgeR, 0, Math.PI * 2)
                ctx.fillStyle = 'rgba(255, 255, 255, 0.06)'
                ctx.fill()
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)'
                ctx.lineWidth = 1
                ctx.stroke()
            }

            ctx.fillStyle = medal ? medal.text : 'rgba(255, 255, 255, 0.85)'
            ctx.font = `${medal ? 22 : 19}px ${F_NUMBER}`
            ctx.textAlign = 'center'
            ctx.textBaseline = 'middle'
            ctx.fillText(`${rank}`, badgeX, centerY + 1)
            ctx.textAlign = 'left'
            ctx.textBaseline = 'alphabetic'

            // ── Avatar ──
            const avatarSize = 52
            const avatarX = badgeX + badgeR + 24
            const avatarY = centerY - avatarSize / 2
            const avCx = avatarX + avatarSize / 2
            const avCy = avatarY + avatarSize / 2

            ctx.beginPath()
            ctx.arc(avCx, avCy, avatarSize / 2 + 3, 0, Math.PI * 2)
            ctx.strokeStyle = medal
                ? this.hexToRgba(medal.tint, 0.9)
                : this.hexToRgba(color, 0.55)
            ctx.lineWidth = 2.5
            ctx.stroke()

            ctx.save()
            ctx.beginPath()
            ctx.arc(avCx, avCy, avatarSize / 2, 0, Math.PI * 2)
            ctx.clip()
            if (avatar) {
                ctx.drawImage(avatar, avatarX, avatarY, avatarSize, avatarSize)
            } else {
                ctx.fillStyle = '#1e2433'
                ctx.fillRect(avatarX, avatarY, avatarSize, avatarSize)
                ctx.fillStyle = 'rgba(255, 255, 255, 0.8)'
                ctx.font = `22px ${F_MEDIUM}`
                ctx.textAlign = 'center'
                ctx.textBaseline = 'middle'
                ctx.fillText(displayName[0].toUpperCase(), avCx, avCy + 1)
                ctx.textAlign = 'left'
                ctx.textBaseline = 'alphabetic'
            }
            ctx.restore()

            // ── Right side: level chip + XP bar ──
            const xpNeeded = this.calculateXpNeeded(member.level, guildData)
            const progress =
                xpNeeded > 0 ? Math.min(member.xp / xpNeeded, 1) : 0

            const barW = 200
            const barH = 12
            const barX = cardX + cardW - 28 - barW
            const barY = centerY + 4

            const chipW = 86
            const chipH = 36
            const chipX = barX - 18 - chipW
            const chipY = centerY - chipH / 2

            this.rr(ctx, chipX, chipY, chipW, chipH, chipH / 2)
            ctx.fillStyle = this.hexToRgba(color, 0.16)
            ctx.fill()
            ctx.strokeStyle = this.hexToRgba(color, 0.45)
            ctx.lineWidth = 1
            ctx.stroke()

            ctx.textAlign = 'center'
            ctx.fillStyle = this.mixHex(color, 0.45)
            ctx.font = `11px ${F_MEDIUM}`
            ctx.fillText('LVL', chipX + 24, chipY + 23)
            ctx.font = `18px ${F_NUMBER}`
            ctx.fillText(`${member.level}`, chipX + 56, chipY + 25)
            ctx.textAlign = 'left'

            // Name + sub line
            const nameX = avatarX + avatarSize + 20
            ctx.fillStyle = '#ffffff'
            ctx.font = `22px ${F_MEDIUM}`
            ctx.fillText(
                this.fitText(ctx, displayName, chipX - 18 - nameX),
                nameX,
                centerY - 3
            )

            ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
            ctx.font = `13px ${F_REGULAR}`
            ctx.fillText(
                `${Math.floor(progress * 100)}% to level ${member.level + 1}`,
                nameX,
                centerY + 20
            )

            // XP text above the bar
            ctx.textAlign = 'right'
            ctx.fillStyle = 'rgba(255, 255, 255, 0.75)'
            ctx.font = `13px ${F_MEDIUM}`
            ctx.fillText(
                `${member.xp.toLocaleString('en-US')} / ${xpNeeded.toLocaleString('en-US')} XP`,
                barX + barW,
                barY - 7
            )
            ctx.textAlign = 'left'

            // Bar track
            this.rr(ctx, barX, barY, barW, barH, barH / 2)
            ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
            ctx.fill()

            if (progress > 0) {
                const fillW = Math.max(barH, progress * barW)
                const fillGrad = ctx.createLinearGradient(
                    barX,
                    0,
                    barX + fillW,
                    0
                )
                fillGrad.addColorStop(0, this.mixHex(color, 0.15))
                fillGrad.addColorStop(1, this.mixHex(color, 0.5))

                ctx.save()
                ctx.shadowColor = this.hexToRgba(color, 0.6)
                ctx.shadowBlur = 10
                this.rr(ctx, barX, barY, fillW, barH, barH / 2)
                ctx.fillStyle = fillGrad
                ctx.fill()
                ctx.restore()

                // Gloss
                ctx.save()
                this.rr(ctx, barX, barY, fillW, barH, barH / 2)
                ctx.clip()
                const gloss = ctx.createLinearGradient(0, barY, 0, barY + barH)
                gloss.addColorStop(0, 'rgba(255, 255, 255, 0.3)')
                gloss.addColorStop(1, 'rgba(255, 255, 255, 0)')
                ctx.fillStyle = gloss
                ctx.fillRect(barX, barY, fillW, barH)
                ctx.restore()
            }
        }

        // ─────────────────────────────────────
        // FOOTER
        // ─────────────────────────────────────
        ctx.textAlign = 'center'
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)'
        ctx.font = `13px ${F_MEDIUM}`
        ctx.fillText(
            `SHOWING TOP ${entries.length} OF ${leaderboard.length} RANKED MEMBERS`,
            W / 2,
            H - 22
        )
        ctx.textAlign = 'left'

        const attachment = new AttachmentBuilder(await kit.encodePNG(canvas), {
            name: 'leaderboard.png',
        })

        await interaction.editReply({ files: [attachment] })
    },

    // ─────────────────────────────────────────
    // HELPERS
    // ─────────────────────────────────────────

    calculateXpNeeded(level, guildData) {
        return leveling.xpForLevel(level, guildData)
    },

    // Rounded-rect path only (no clip), so shadows and glows still render
    rr(ctx, x, y, w, h, r) {
        ctx.beginPath()
        ctx.roundRect(x, y, w, h, r)
        return ctx
    },

    // Cached download (shared LRU in canvasKit); null on failure
    loadImg(url) {
        return kit.loadImg(url)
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

    hexToRgba(hex, alpha) {
        const [r, g, b] = this.hexToRgb(hex)
        return `rgba(${r}, ${g}, ${b}, ${alpha})`
    },

    // Mix a colour towards white by `amount` (0–1)
    mixHex(hex, amount) {
        const [r, g, b] = this.hexToRgb(hex)
        const mix = (c) => Math.round(c + (255 - c) * amount)
        return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`
    },
}
