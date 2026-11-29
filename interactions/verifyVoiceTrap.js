// interactions/verifyVoiceTrap.js
// Verify captcha buttons, voice-room control panels and trap counter buttons.
//
// Moved out of events/ported/interactionCreatePort.js into the shared
// interaction router — the whole events/ported/ staging folder is retired.
//
// customIds handled:
//   verify_button        -> opens a captcha challenge (image + answer buttons)
//   verify_answer_*       -> checks the selected answer button
//   trap_stat_*          -> display-only counter buttons
//   cv_rename            -> opens the voice-room rename modal
//   cv_rename_modal      -> applies the submitted rename
//   cv_privacy           -> toggles the voice room between public / private
//   cv_limit             -> sets the voice room user limit from the select menu
//   cv_invite            -> grants access to the selected members

const {
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle,
    ActionRowBuilder,
} = require('discord.js')
const VoiceRoom = require('../models/VoiceRoom')
const vc = require('../functions/verifyCaptcha')
const voice = require('../functions/voiceService')
const { replyError, replySuccess, buildContainer } = require('../utils/embeds')

// Plain V2 notice for channel/DM sends (no pings).
const notice = (opts) => {
    const { containers, flags } = buildContainer(opts)
    return { components: containers, flags, allowedMentions: { parse: [] } }
}

const ID = 'verifyVoiceTrap'

module.exports = handler
module.exports.ID = ID

async function handler(interaction) {
    // ---- Verify button: opens captcha with answer buttons ----
    if (
        interaction.isButton() &&
        interaction.customId === vc.VERIFY_BUTTON_ID
    ) {
        await vc
            .openVerifyCaptcha(interaction)
            .catch((err) =>
                console.error(
                    '[verify] open captcha failed:',
                    err?.message ?? err
                )
            )
        return true
    }

    // ---- Captcha answer button: check the selected answer ----
    if (
        interaction.isButton() &&
        interaction.customId.startsWith(vc.CAPTCHA_ANSWER_PREFIX)
    ) {
        await vc
            .checkCaptchaAnswer(interaction)
            .catch((err) =>
                console.error(
                    '[verify] captcha check failed:',
                    err?.message ?? err
                )
            )
        return true
    }

    // ---- Trap stat buttons: display-only ----
    if (
        interaction.isButton() &&
        interaction.customId.startsWith('trap_stat_')
    ) {
        await replyError(interaction, 'This counter is display-only.').catch(
            () => {}
        )
        return true
    }

    // ---- Voice panel interactions: only inside a spawned voice room ----
    const isVoiceAction =
        interaction.customId === voice.CV_RENAME_ID ||
        interaction.customId === voice.CV_RENAME_MODAL_ID ||
        interaction.customId === voice.CV_PRIVACY_ID ||
        interaction.customId === voice.CV_LIMIT_ID ||
        interaction.customId === voice.CV_INVITE_ID
    if (!isVoiceAction) return false
    if (!interaction.inGuild()) return true

    const row = await VoiceRoom.findOne({
        guildId: interaction.guildId,
        channelId: interaction.channelId,
    }).lean()
    if (!row) {
        await replyError(
            interaction,
            'This is not a spawned voice channel.'
        ).catch(() => {})
        return true
    }
    if (!voice.canControlVoice(row, interaction.member)) {
        await replyError(
            interaction,
            'Only the channel owner or a moderator can manage this room.'
        ).catch(() => {})
        return true
    }

    // cv_rename -> open the rename modal
    if (interaction.isButton() && interaction.customId === voice.CV_RENAME_ID) {
        const channel = interaction.guild.channels.cache.get(
            interaction.channelId
        )
        const current =
            channel?.name?.replace(/\s*\|\s*\d+$/, '').slice(0, 90) ?? ''
        const modal = new ModalBuilder()
            .setCustomId(voice.CV_RENAME_MODAL_ID)
            .setTitle('Rename Room')
            .addComponents(
                new ActionRowBuilder().addComponents(
                    new TextInputBuilder()
                        .setCustomId(voice.CV_RENAME_INPUT_ID)
                        .setLabel('New room name')
                        .setStyle(TextInputStyle.Short)
                        .setRequired(true)
                        .setMinLength(1)
                        .setMaxLength(90)
                        .setValue(current)
                )
            )
        await interaction.showModal(modal).catch(() => {})
        return true
    }

    // cv_rename_modal -> apply the submitted rename
    if (
        interaction.isModalSubmit() &&
        interaction.customId === voice.CV_RENAME_MODAL_ID
    ) {
        const content = (
            interaction.fields.getTextInputValue(voice.CV_RENAME_INPUT_ID) ?? ''
        )
            .replace(/[\r\n]+/g, ' ')
            .replace(/[`\\]/g, '')
            .trim()
            .slice(0, 90)
        if (!content) {
            await replyError(interaction, 'The new room name is empty.').catch(
                () => {}
            )
            return true
        }
        const channel = await interaction.guild.channels
            .fetch(interaction.channelId)
            .catch(() => null)
        if (!channel?.isVoiceBased()) {
            await replyError(
                interaction,
                'This is not a spawned voice channel.'
            ).catch(() => {})
            return true
        }
        // Renames are rate-limited (2 per 10 min) and can queue; defer so the token outlives the wait.
        await interaction.deferReply({ ephemeral: true }).catch(() => {})
        try {
            await channel.setName(
                content,
                `Room renamed by ${interaction.user.id}`
            )
        } catch (err) {
            await replyError(
                interaction,
                `Could not rename: ${err.message}`
            ).catch(() => {})
            return true
        }
        await channel
            .send(
                notice({
                    color: 'info',
                    description: `✏️ Room renamed to **${content}** by <@${interaction.user.id}>.`,
                })
            )
            .catch(() => {})
        await voice.refreshVoicePanel(channel, row)
        await replySuccess(
            interaction,
            `Room renamed to **${content}**.`
        ).catch(() => {})
        return true
    }

    // cv_privacy -> toggle public/private
    if (
        interaction.isButton() &&
        interaction.customId === voice.CV_PRIVACY_ID
    ) {
        const channel = await interaction.guild.channels
            .fetch(interaction.channelId)
            .catch(() => null)
        if (!channel?.isVoiceBased()) {
            await replyError(
                interaction,
                'This is not a spawned voice channel.'
            ).catch(() => {})
            return true
        }
        const wasPrivate = voice.isPrivateVoice(channel)
        try {
            await voice.setRoomPrivacy(
                channel,
                row,
                !wasPrivate,
                interaction.user.id
            )
        } catch (err) {
            await replyError(
                interaction,
                `Could not change privacy: ${err.message}`
            ).catch(() => {})
            return true
        }
        await voice.refreshVoicePanel(channel, row)
        await replySuccess(
            interaction,
            `Room is now **${wasPrivate ? 'public' : 'private'}**.`
        ).catch(() => {})
        return true
    }

    // cv_limit -> apply the user-limit select menu choice
    if (
        interaction.isStringSelectMenu() &&
        interaction.customId === voice.CV_LIMIT_ID
    ) {
        const channel = await interaction.guild.channels
            .fetch(interaction.channelId)
            .catch(() => null)
        if (!channel?.isVoiceBased()) {
            await replyError(
                interaction,
                'This is not a spawned voice channel.'
            ).catch(() => {})
            return true
        }
        const value = Number(interaction.values[0])
        const limit = voice.LIMIT_OPTIONS.includes(value) ? value : 0
        try {
            await channel.edit(
                { userLimit: limit },
                `User limit set by ${interaction.user.id}`
            )
        } catch (err) {
            await replyError(
                interaction,
                `Could not set limit: ${err.message}`
            ).catch(() => {})
            return true
        }
        await voice.refreshVoicePanel(channel, row)
        await replySuccess(
            interaction,
            `User limit set to **${voice.limitLabel(limit)}**.`
        ).catch(() => {})
        return true
    }

    // cv_invite -> grant access to the selected members + DM invite links
    if (
        interaction.isUserSelectMenu() &&
        interaction.customId === voice.CV_INVITE_ID
    ) {
        const channel = await interaction.guild.channels
            .fetch(interaction.channelId)
            .catch(() => null)
        if (!channel?.isVoiceBased()) {
            await replyError(
                interaction,
                'This is not a spawned voice channel.'
            ).catch(() => {})
            return true
        }
        const invited = []
        for (const [userId, user] of interaction.users) {
            if (userId === row.ownerId || user.bot) continue
            try {
                await channel.permissionOverwrites.edit(
                    userId,
                    voice.VOICE_MEMBER_ALLOW,
                    { reason: `Invited by ${interaction.user.id}` }
                )
                invited.push(userId)
            } catch (err) {
                console.error('[voiceRooms] invite failed:', err.message)
            }
        }
        let link = null
        if (invited.length) {
            try {
                // 24h, so room invites don't pile up as permanent server invites.
                const invite = await channel.createInvite({
                    unique: true,
                    maxAge: 86400,
                    maxUses: invited.length,
                    reason: `Voice room invite by ${interaction.user.id}`,
                })
                link = `https://discord.gg/${invite.code}`
            } catch (err) {
                console.error('[voiceRooms] invite link failed:', err.message)
            }
            for (const userId of invited) {
                if (!link) break
                const user = interaction.users.get(userId)
                await user
                    .send(
                        notice({
                            color: 'info',
                            title: '🔊 Voice room invite',
                            description: `<@${interaction.user.id}> invited you to **${channel.name}** in **${interaction.guild.name}**.
${link}`,
                        })
                    )
                    .catch(() => null)
            }
        }
        await replySuccess(
            interaction,
            invited.length
                ? `Invited **${invited.length}** member(s).`
                : 'No one new was invited.'
        ).catch(() => {})
        return true
    }

    return false
}
