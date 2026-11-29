const { SlashCommandBuilder } = require('discord.js')
const { replyAction, replyError } = require('../../utils/embeds')
const { formatTime } = require('../../utils/utils')
const {
    trackChoices,
    playlistChoice,
    respondSafe,
} = require('../../utils/autocomplete')
const {
    applyDefaultVolume,
    voiceJoinError,
    sameVoiceError,
    searchTracks,
} = require('../../utils/musicAccess')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('play')
        .setDescription('Play a song or playlist from different Sources')

        .addStringOption((option) =>
            option
                .setName('query')
                .setDescription('Song name or URL')
                .setRequired(true)
                .setAutocomplete(true)
        )
        .addStringOption((option) =>
            option
                .setName('source')
                .setDescription('The source you want to play the music from')
                .addChoices(
                    { name: 'Youtube', value: 'ytsearch' },
                    { name: 'Youtube Music', value: 'ytmsearch' },
                    { name: 'Spotify', value: 'spsearch' },
                    { name: 'Soundcloud', value: 'scsearch' },
                    { name: 'Deezer', value: 'dzsearch' }
                )
        ),

    async autocomplete(interaction) {
        try {
            const query = interaction.options.getFocused()
            const member = interaction.member
            if (!member?.voice?.channel) {
                return respondSafe(interaction, [
                    {
                        name: '⚠️ Join a voice channel first!',
                        value: 'join_vc',
                    },
                ])
            }
            if (!query.trim()) {
                return respondSafe(interaction, [
                    {
                        name: 'Start typing to search for songs...',
                        value: 'start_typing',
                    },
                ])
            }

            const source = 'spsearch'

            try {
                // Never create a player from autocomplete (it fires on every keystroke).
                const results = await searchTracks(
                    interaction.client,
                    interaction.guildId,
                    { query, source }
                )

                if (!results?.tracks?.length) {
                    return respondSafe(interaction, [
                        { name: 'No results found', value: 'no_results' },
                    ])
                }

                if (results.loadType === 'playlist') {
                    // Playlist row: value is the raw typed query, clamped.
                    return respondSafe(
                        interaction,
                        playlistChoice(
                            results.playlist,
                            results.tracks.length,
                            query
                        )
                    )
                }

                // Track rows: names/values clamped to Discord's 1-100 char
                // limit, max 25 rows, duplicate values removed.
                return respondSafe(interaction, trackChoices(results.tracks))
            } catch (searchError) {
                console.error('[play autocomplete] search failed:', searchError)
                return respondSafe(interaction, [
                    { name: 'Error searching for tracks', value: 'error' },
                ])
            }
        } catch (error) {
            console.error('[play autocomplete] failed:', error)
            return respondSafe(interaction, [
                { name: 'An error occurred', value: 'error' },
            ])
        }
    },

    async execute(interaction) {
        const client = interaction.client
        const query = interaction.options.getString('query')
        const member = interaction.member
        const source = interaction.options.getString('source') || 'spsearch'

        // Sentinel values from the autocomplete hints.
        if (
            query === 'join_vc' ||
            query === 'start_typing' ||
            query === 'error' ||
            query === 'no_results'
        ) {
            return replyError(
                interaction,
                query === 'no_results'
                    ? 'No results found! Try a different search term.'
                    : 'Please join a voice channel and select a valid song!'
            )
        }

        const joinError = voiceJoinError(interaction)
        if (joinError) return replyError(interaction, joinError)

        let player = client.lavalink.players.get(interaction.guild.id)
        if (player) {
            const vcError = sameVoiceError(interaction, player)
            if (vcError) return replyError(interaction, vcError)
        }

        await interaction.deferReply()

        if (!player) {
            player = client.lavalink.createPlayer({
                guildId: interaction.guild.id,
                voiceChannelId: member.voice.channelId,
                textChannelId: interaction.channelId,
                selfDeaf: true,
            })
            // Guild default volume from /musicsettings volume.
            await applyDefaultVolume(interaction, player).catch(() => {})
        }

        let search
        try {
            if (!player.connected) await player.connect()
            search = await player.search({ query, source }, member)
        } catch (searchError) {
            console.error('[play] search failed:', searchError)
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

        const startIfIdle = async () => {
            if (!player.playing && !player.paused) await player.play()
        }

        if (search.loadType === 'playlist') {
            for (const track of search.tracks)
                track.userData = { requester: member }
            await player.queue.add(search.tracks)
            await startIfIdle()

            const first = search.tracks[0]
            const total = search.tracks.reduce(
                (acc, t) => acc + (t.info.isStream ? 0 : t.info.duration || 0),
                0
            )
            return replyAction(interaction, {
                color: 'music',
                title: '📃 Playlist queued',
                description: `**${search.playlist?.title ?? 'Playlist'}**
**${search.tracks.length}** tracks · **${formatTime(total)}**`,
                thumbnailUrl: first.info.artworkUrl || undefined,
            })
        }

        const track = search.tracks[0]
        track.userData = { requester: member }
        await player.queue.add(track)
        const startedNow = !player.playing && !player.paused
        await startIfIdle()

        return replyAction(interaction, {
            color: 'music',
            title: startedNow ? '🎵 Now playing' : '🎵 Added to queue',
            description:
                `**[${track.info.title}](${track.info.uri})**
${track.info.author}` +
                ` · **${track.info.isStream ? 'LIVE' : formatTime(track.info.duration)}**` +
                (startedNow
                    ? ''
                    : ` · #${player.queue.tracks.length} in queue`),
            thumbnailUrl: track.info.artworkUrl || undefined,
        })
    },
}
