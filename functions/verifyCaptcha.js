// functions/verifyCaptcha.js
// One-click captcha verification — no modal, no gate, no channel locking.
//
// Flow:
// 1. User clicks Verify → openVerifyCaptcha(interaction)
//    - Generates a captcha image (8 chars, wave distortion, heavy noise)
//    - Replies ephemerally with the image + 4 multiple-choice buttons
// 2. User clicks an answer → checkCaptchaAnswer(interaction)
//    - Correct → grant the verified role
//    - Wrong → attempt counted, a fresh captcha replaces the prompt
//    - MAX_ATTEMPTS wrong answers → kick (selfbot defense)
//
// Sessions are per user and expire SESSION_TTL_MS after the FIRST open: pressing
// Verify again reuses the session, so re-opening never resets the attempt counter.
// Answer customIds carry the session id: verify_answer_<sessionId>_<answer>.

const {
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags,
    AttachmentBuilder,
    PermissionFlagsBits,
} = require('discord.js')
const VerifySession = require('../models/VerifySession')
const { generateCaptcha, LENGTH } = require('../utils/captcha')
const {
    ensureVerifyRole,
    isVerifyEnabled,
    verifyRoleProblem,
} = require('./verifyService')
const { buildContainer, replyError, replyInfo } = require('../utils/embeds')

const VERIFY_BUTTON_ID = 'verify_button'
const CAPTCHA_ANSWER_PREFIX = 'verify_answer_'
const SESSION_TTL_MS = 5 * 60 * 1000
const MAX_ATTEMPTS = 3

function parseAnswerId(customId) {
    const rest = customId.slice(CAPTCHA_ANSWER_PREFIX.length)
    const sep = rest.indexOf('_')
    if (sep < 0) return { sessionId: null, answer: rest } // pre-update prompt
    return { sessionId: rest.slice(0, sep), answer: rest.slice(sep + 1) }
}

function buildPrompt(guildName, sessionId, options, attemptsLeft, retry) {
    const { containers } = buildContainer({
        color: retry ? 'warn' : 'info',
        title: retry ? '❌ Wrong answer — try this one' : '🧩 Captcha',
        description: [
            `Pick the button matching the characters in the image to verify in **${guildName}**.`,
            `-# **${attemptsLeft}** attempt(s) left · failing them all kicks you.`,
        ].join('\n'),
    })
    const buttons = options.map((opt) =>
        new ButtonBuilder()
            .setCustomId(`${CAPTCHA_ANSWER_PREFIX}${sessionId}_${opt}`)
            .setLabel(opt)
            .setStyle(ButtonStyle.Secondary)
    )
    containers[0]
        .addMediaGalleryComponents(
            new MediaGalleryBuilder().addItems(
                new MediaGalleryItemBuilder().setURL('attachment://captcha.png')
            )
        )
        .addActionRowComponents(
            new ActionRowBuilder().addComponents(buttons.slice(0, 2)),
            new ActionRowBuilder().addComponents(buttons.slice(2, 4))
        )
    return containers
}

// Final state of the prompt: no buttons left, image removed.
function finalPayload(opts) {
    return {
        components: buildContainer(opts).containers,
        files: [],
        attachments: [],
        flags: MessageFlags.IsComponentsV2,
    }
}

async function resolveAssignableRole(guild) {
    const role = await ensureVerifyRole(guild).catch(() => null)
    return { role, problem: verifyRoleProblem(guild, role) }
}

async function openVerifyCaptcha(interaction) {
    if (!interaction.inGuild()) return
    await interaction.deferReply({ ephemeral: true })

    if (!(await isVerifyEnabled(interaction.guildId))) {
        return replyError(
            interaction,
            'Verification is not configured. Ask a staff member to run `/verify setup`.'
        )
    }
    const member = await interaction.guild.members
        .fetch(interaction.user.id)
        .catch(() => null)
    if (!member)
        return replyError(interaction, 'Could not resolve your membership.')

    const { role, problem } = await resolveAssignableRole(interaction.guild)
    if (problem)
        return replyError(
            interaction,
            `Verification is misconfigured — tell a staff member: ${problem}`
        )
    if (member.roles.cache.has(role.id))
        return replyInfo(interaction, 'You are already verified.')

    const { text, pngBuffer, options } = await generateCaptcha()

    // Reuse the live session (keeps its attempt count + expiry), or start one.
    const session = await VerifySession.findOneAndUpdate(
        {
            guildId: interaction.guildId,
            userId: interaction.user.id,
            verified: false,
            expiresAt: { $gt: new Date() },
        },
        {
            $set: { expected: text, channelId: interaction.channelId },
            $setOnInsert: {
                attempts: 0,
                maxAttempts: MAX_ATTEMPTS,
                expiresAt: new Date(Date.now() + SESSION_TTL_MS),
            },
        },
        { upsert: true, new: true }
    )
    if (session.attempts >= session.maxAttempts) {
        return replyError(
            interaction,
            `Too many failed attempts. Try again <t:${Math.floor(session.expiresAt.getTime() / 1000)}:R>.`
        )
    }

    return interaction.editReply({
        components: buildPrompt(
            interaction.guild.name,
            session._id,
            options,
            session.maxAttempts - session.attempts,
            false
        ),
        files: [new AttachmentBuilder(pngBuffer, { name: 'captcha.png' })],
        flags: MessageFlags.IsComponentsV2,
    })
}

async function checkCaptchaAnswer(interaction) {
    if (!interaction.inGuild()) return
    const { sessionId, answer } = parseAnswerId(interaction.customId)

    // Scoped to the clicking user: nobody can answer (or burn attempts on) someone else's captcha.
    const filter = {
        guildId: interaction.guildId,
        userId: interaction.user.id,
        verified: false,
        expiresAt: { $gt: new Date() },
    }
    if (sessionId) {
        if (!/^[a-f0-9]{24}$/.test(sessionId))
            return replyError(interaction, 'Invalid captcha button.')
        filter._id = sessionId
    }
    await interaction.deferUpdate()

    const session = await VerifySession.findOne(filter)
        .sort({ createdAt: -1 })
        .lean()
    if (!session) {
        return interaction.editReply(
            finalPayload({
                color: 'neutral',
                description:
                    '⌛ This captcha expired. Press **Verify** again for a new one.',
            })
        )
    }

    if (answer === session.expected) {
        // Atomic: a double-click can only claim the session once.
        const claimed = await VerifySession.findOneAndUpdate(
            { _id: session._id, verified: false, expected: answer },
            { $set: { verified: true } }
        )
        if (!claimed) return

        const { role, problem } = await resolveAssignableRole(interaction.guild)
        const member = await interaction.guild.members
            .fetch(interaction.user.id)
            .catch(() => null)
        const failure =
            problem ?? (member ? null : 'Could not resolve your membership.')
        const added =
            !failure &&
            (await member.roles
                .add(role, 'Verified via captcha')
                .then(() => true)
                .catch((err) => {
                    console.error(
                        '[verifyCaptcha] role add failed:',
                        err.message
                    )
                    return false
                }))
        if (!added) {
            // Let them retry with the same session instead of losing their pass.
            await VerifySession.updateOne(
                { _id: session._id },
                { $set: { verified: false } }
            )
            return interaction.editReply(
                finalPayload({
                    color: 'error',
                    description: `❌ Could not assign the verified role. ${failure ?? 'Try again in a moment.'}`,
                })
            )
        }
        return interaction.editReply(
            finalPayload({
                color: 'success',
                title: '✅ Verified',
                description: `Welcome to **${interaction.guild.name}** — you now have <@&${role.id}>.`,
            })
        )
    }

    // Wrong answer: count it atomically and swap in a fresh captcha.
    const next = await generateCaptcha()
    const updated = await VerifySession.findOneAndUpdate(
        { _id: session._id, verified: false, expected: session.expected },
        { $inc: { attempts: 1 }, $set: { expected: next.text } },
        { new: true }
    ).lean()
    if (!updated) return // a concurrent click already rotated this captcha

    if (updated.attempts >= updated.maxAttempts) {
        const member = await interaction.guild.members
            .fetch(interaction.user.id)
            .catch(() => null)
        const exempt =
            !member ||
            !member.kickable ||
            member.permissions.has(PermissionFlagsBits.ManageGuild) ||
            member.permissions.has(PermissionFlagsBits.ModerateMembers)
        const kicked =
            !exempt &&
            (await member
                .kick('Failed captcha verification too many times')
                .then(() => true)
                .catch(() => false))
        // Kicked: clean slate on rejoin. Not kicked: the spent session blocks retries until it expires.
        if (kicked) await VerifySession.deleteOne({ _id: updated._id })
        return interaction.editReply(
            finalPayload({
                color: 'error',
                title: kicked ? '❌ Kicked' : '❌ Out of attempts',
                description: kicked
                    ? `You failed the captcha ${updated.maxAttempts} times. Rejoin when you can verify.`
                    : `You failed the captcha too many times. Try again <t:${Math.floor(new Date(updated.expiresAt).getTime() / 1000)}:R>.`,
            })
        )
    }

    return interaction.editReply({
        components: buildPrompt(
            interaction.guild.name,
            updated._id,
            next.options,
            updated.maxAttempts - updated.attempts,
            true
        ),
        files: [new AttachmentBuilder(next.pngBuffer, { name: 'captcha.png' })],
        attachments: [],
        flags: MessageFlags.IsComponentsV2,
    })
}

module.exports = {
    openVerifyCaptcha,
    checkCaptchaAnswer,
    parseAnswerId,
    VERIFY_BUTTON_ID,
    CAPTCHA_ANSWER_PREFIX,
    MAX_ATTEMPTS,
    LENGTH,
}
