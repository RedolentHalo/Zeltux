const {
    SlashCommandBuilder,
    StringSelectMenuBuilder,
    StringSelectMenuOptionBuilder,
    ActionRowBuilder,
    MessageFlags,
} = require('discord.js')
const {
    buildContainer,
    replyError,
    replyAction,
} = require('../../utils/embeds')
const {
    applyDefaultVolume,
    voiceJoinError,
    sameVoiceError,
    searchTracks,
} = require('../../utils/musicAccess')
const { truncate } = require('../../utils/autocomplete')
const { formatTime } = require('../../utils/utils')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('search')
        .setDescription('Search for a song to add to the queue')
        .addStringOption((option) =>
            option
                .setName('query')
                .setDescription('Song name or URL')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('source')
                .setDescription('The source you want to search from')
                .addChoices(
                    { name: 'Youtube', value: 'ytsearch' },
                    { name: 'Youtube Music', value: 'ytmsearch' },
                    { name: 'Spotify', value: 'spsearch' },
                    { name: 'Soundcloud', value: 'scsearch' },
                    { name: 'Deezer', value: 'dzsearch' }
                )
        ),
    async execute(interaction) {
        const client = interaction.client
        const query = interaction.options.getString('query')
        const member = interaction.member
        const source = interaction.options.getString('source') || 'spsearch'

        const joinError = voiceJoinError(interaction)
        if (joinError) return replyError(interaction, joinError)
        const existing = client.lavalink.players.get(interaction.guild.id)
        if (existing) {
            const vcError = sameVoiceError(interaction, existing)
            if (vcError) return replyError(interaction, vcError)
        }

        await interaction.deferReply()

        let search
        try {
            // Searching doesn't need a player; one is created only when a track is picked.
            search = await searchTracks(
                client,
                interaction.guild.id,
                { query, source },
                member
            )
        } catch (error) {
            console.error('[search] failed:', error)
            return replyError(
                interaction,
                'The search failed. Please try again in a moment.'
            )
        }

        if (!search?.tracks?.length) {
            return replyError(
                interaction,
                'No results found! Try a different search term.'
            )
        }

        const tracks = search.tracks.slice(0, 10)

        // Select-menu values are index-based: option values are capped at
        // 100 characters by Discord and some source URIs are longer.
        const selectMenu = new StringSelectMenuBuilder()
            .setCustomId('search_select')
            .setPlaceholder('Select a song to add to the queue')
            .addOptions(
                tracks.map((track, index) =>
                    new StringSelectMenuOptionBuilder()
                        .setLabel(
                            truncate(
                                `${index + 1}. ${track.info.title ?? 'Unknown'}`
                            )
                        )
                        .setDescription(
                            truncate(
                                `By ${track.info.author ?? 'Unknown'} • ${trackLength(track)}`
                            )
                        )
                        .setValue(String(index))
                )
            )

        const { containers } = buildContainer({
            color: 'music',
            title: `🔍 Results for "${truncate(query, 80)}"`,
            description: tracks
                .map(
                    (track, index) =>
                        `**${index + 1}.** [${truncate(track.info.title ?? 'Unknown', 80)}](${track.info.uri}) · ${track.info.author} · **${trackLength(track)}**`
                )
                .join('\n'),
            thumbnailUrl: tracks[0].info.artworkUrl || undefined,
            footerText: `${getSourceEmoji(source)} ${getSourceName(source)} · pick within 30s`,
        })

        const response = await interaction.editReply({
            components: [
                ...containers,
                new ActionRowBuilder().addComponents(selectMenu),
            ],
            flags: MessageFlags.IsComponentsV2,
        })

        const collector = response.createMessageComponentCollector({
            filter: (i) => i.user.id === interaction.user.id,
            time: 30000,
        })

        collector.on('collect', async (i) => {
            const selectedTrack = tracks[Number(i.values?.[0])]
            if (!selectedTrack) {
                return replyError(
                    i,
                    'Track not found! Please try searching again.'
                ).catch(() => {})
            }

            try {
                // The listener may have moved since the search was sent.
                const freshMember = await interaction.guild.members
                    .fetch(i.user.id)
                    .catch(() => i.member)
                const ctx = {
                    member: freshMember,
                    guild: interaction.guild,
                    guildId: interaction.guildId,
                }
                const err = voiceJoinError(ctx)
                let player = client.lavalink.players.get(interaction.guild.id)
                const vcErr =
                    err ?? (player ? sameVoiceError(ctx, player) : null)
                if (vcErr) return replyError(i, vcErr).catch(() => {})

                if (!player) {
                    player = client.lavalink.createPlayer({
                        guildId: interaction.guild.id,
                        voiceChannelId: freshMember.voice.channelId,
                        textChannelId: interaction.channelId,
                        selfDeaf: true,
                    })
                    await applyDefaultVolume(interaction, player).catch(
                        () => {}
                    )
                }
                if (!player.connected) await player.connect()

                selectedTrack.userData = { requester: freshMember }
                await player.queue.add(selectedTrack)
                const startedNow = !player.playing && !player.paused
                if (startedNow) await player.play()

                const added = buildContainer({
                    color: 'music',
                    title: startedNow ? '🎵 Now playing' : '🎵 Added to queue',
                    description:
                        `**[${selectedTrack.info.title}](${selectedTrack.info.uri})**\n${selectedTrack.info.author}` +
                        ` · **${trackLength(selectedTrack)}**` +
                        (startedNow
                            ? ''
                            : ` · #${player.queue.tracks.length} in queue`),
                    thumbnailUrl: selectedTrack.info.artworkUrl || undefined,
                })
                await i.update({
                    components: added.containers,
                    flags: MessageFlags.IsComponentsV2,
                })
                collector.stop('picked')
            } catch (error) {
                console.error('Error adding track:', error)
                return replyError(
                    i,
                    'Error adding track to queue. Please try again.'
                ).catch(() => {})
            }
        })

        collector.on('end', async (_collected, reason) => {
            if (reason === 'picked') return
            await replyAction(interaction, {
                color: 'neutral',
                description: '⏱️ Search timed out. Please try again.',
            }).catch(() => {})
        })
    },
}

const trackLength = (track) =>
    track.info.isStream ? 'LIVE' : formatTime(track.info.duration)

function getSourceEmoji(source) {
    const emojis = {
        ytsearch: '📺',
        ytmsearch: '🎵',
        spsearch: '💚',
        scsearch: '🟠',
        dzsearch: '💿',
    }
    return emojis[source] || '🎵'
}

function getSourceName(source) {
    const names = {
        ytsearch: 'YouTube',
        ytmsearch: 'YouTube Music',
        spsearch: 'Spotify',
        scsearch: 'SoundCloud',
        dzsearch: 'Deezer',
    }
    return names[source] || 'Unknown Source'
}
