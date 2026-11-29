const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const {
    replyAction,
    replySuccess,
    editReplyAction,
} = require('../../utils/embeds')
const { getSettings, updateSettings } = require('../../utils/guildSettings')
const { invalidateMusicCache, votesNeeded } = require('../../utils/musicAccess')

// /musicsettings — per-guild music defaults: DJ role, default volume and
// skip-voting behaviour. Stored in models/GuildSettings.js (music section),
// read by the player on creation and by /controls + /filters via
// utils/musicAccess.js.

module.exports = {
    data: new SlashCommandBuilder()
        .setName('musicsettings')
        .setDescription(
            'Configure music: DJ role, default volume and skip voting'
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((sub) =>
            sub
                .setName('djrole')
                .setDescription('Set or clear the DJ role')
                .addRoleOption((option) =>
                    option
                        .setName('role')
                        .setDescription(
                            'The DJ role (bypasses skip voting, can use filters)'
                        )
                        .setRequired(false)
                )
                .addBooleanOption((option) =>
                    option
                        .setName('clear')
                        .setDescription('Remove the DJ role requirement')
                        .setRequired(false)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('volume')
                .setDescription('Default player volume for new players')
                .addIntegerOption((option) =>
                    option
                        .setName('value')
                        .setDescription(
                            'Volume from 0 to 150 (100 is the default)'
                        )
                        .setRequired(true)
                        .setMinValue(0)
                        .setMaxValue(150)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('voting')
                .setDescription('Configure skip voting for non-DJ members')
                .addBooleanOption((option) =>
                    option
                        .setName('enabled')
                        .setDescription('Enable or disable skip voting')
                        .setRequired(true)
                )
                .addIntegerOption((option) =>
                    option
                        .setName('min_users')
                        .setDescription(
                            'Only vote when at least this many humans listen (default 3)'
                        )
                        .setRequired(false)
                        .setMinValue(1)
                        .setMaxValue(100)
                )
                .addNumberOption((option) =>
                    option
                        .setName('threshold')
                        .setDescription(
                            'Fraction of listeners needed to skip (default 0.5 = majority)'
                        )
                        .setRequired(false)
                        .setMinValue(0.1)
                        .setMaxValue(1)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('view')
                .setDescription('Show the current music settings')
        ),

    async execute(interaction) {
        if (
            !interaction.inGuild() ||
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyAction(interaction, {
                color: 'error',
                description:
                    'You need the `ManageGuild` permission to change music settings.',
            })
        }

        await interaction.deferReply({ ephemeral: true })
        const sub = interaction.options.getSubcommand()
        const guildId = interaction.guildId

        try {
            if (sub === 'djrole') {
                const clear = interaction.options.getBoolean('clear')
                const role = interaction.options.getRole('role')

                if (clear || !role) {
                    await updateSettings(guildId, { 'music.djRoleId': null })
                    invalidateMusicCache(guildId)
                    return editReplyAction(interaction, {
                        color: 'success',
                        description:
                            '🎧 DJ role cleared — nobody gets DJ powers from a role (admins with ManageGuild still count).',
                    })
                }

                if (role.id === interaction.guildId) {
                    return editReplyAction(interaction, {
                        color: 'error',
                        description:
                            "❌ @everyone can't be the DJ role — that would let anyone bypass skip voting.",
                    })
                }
                await updateSettings(guildId, { 'music.djRoleId': role.id })
                invalidateMusicCache(guildId)
                return editReplyAction(interaction, {
                    color: 'success',
                    description: `🎧 DJ role set to ${role}. Members with it can skip instantly and use filters while others are listening.`,
                })
            }

            if (sub === 'volume') {
                const value = interaction.options.getInteger('value')
                await updateSettings(guildId, { 'music.defaultVolume': value })
                invalidateMusicCache(guildId)
                return editReplyAction(interaction, {
                    color: 'success',
                    description: `🔊 Default player volume set to \`${value}\`. New players start at this volume — existing players are unchanged.`,
                })
            }

            if (sub === 'voting') {
                const enabled = interaction.options.getBoolean('enabled')
                const minUsers = interaction.options.getInteger('min_users')
                const threshold = interaction.options.getNumber('threshold')

                const patch = { 'music.voteSkip.enabled': enabled }
                if (minUsers != null)
                    patch['music.voteSkip.minUsers'] = minUsers
                if (threshold != null)
                    patch['music.voteSkip.threshold'] = Math.max(
                        0.1,
                        Math.min(1, threshold)
                    )
                await updateSettings(guildId, patch)
                invalidateMusicCache(guildId)

                const current = (await getSettings(guildId)).music
                const lines = [
                    `Skip voting: **${enabled ? 'enabled' : 'disabled'}**`,
                ]
                if (enabled) {
                    lines.push(
                        `Minimum listeners before a vote starts: **${current?.voteSkip?.minUsers ?? 3}**`,
                        `Votes needed: **ceil(listeners × ${current?.voteSkip?.threshold ?? 0.5})** (min 2) — e.g. 4 listeners → ${votesNeeded(4, current?.voteSkip?.threshold ?? 0.5)} votes`
                    )
                }
                return editReplyAction(interaction, {
                    color: 'success',
                    title: '🗳️ Skip Voting Updated',
                    description: lines.join('\n'),
                })
            }

            // --- view ---
            const settings = await getSettings(guildId)
            const music = settings.music ?? {}
            const vote = music.voteSkip ?? {}
            const djRole = music.djRoleId
                ? `<@&${music.djRoleId}>`
                : '*not set — ManageGuild members act as DJ*'
            const enabled = vote.enabled !== false

            return editReplyAction(interaction, {
                color: 'music',
                title: '🎵 Music Settings',
                description:
                    `**DJ role:** ${djRole}\n` +
                    `**Default volume:** \`${music.defaultVolume ?? 100}\`\n` +
                    `**Skip voting:** ${enabled ? 'enabled' : 'disabled'}` +
                    (enabled
                        ? `\n**Vote kicks in at:** ${vote.minUsers ?? 3}+ human listeners\n` +
                          `**Votes needed:** ceil(listeners × ${vote.threshold ?? 0.5}), min 2`
                        : ''),
                fields: [
                    {
                        name: 'How it works',
                        value: 'DJs (and anyone alone with the bot) skip instantly. Everyone else starts a 60s vote when the voice channel is busy.',
                    },
                ],
            })
        } catch (error) {
            console.error('[musicsettings] Error:', error)
            return editReplyAction(interaction, {
                color: 'error',
                description:
                    'Something went wrong updating the music settings. Please try again.',
            })
        }
    },
}
