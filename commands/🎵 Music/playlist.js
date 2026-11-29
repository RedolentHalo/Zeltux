const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} = require('discord.js')
const Playlist = require('../../models/Playlist')
const {
    buildContainer,
    editReplyAction,
    replyError,
    replySuccess,
} = require('../../utils/embeds')
const {
    applyDefaultVolume,
    voiceJoinError,
    sameVoiceError,
    searchTracks,
} = require('../../utils/musicAccess')
const {
    trackChoices,
    playlistChoice,
    storedPlaylistChoice,
    respondSafe,
} = require('../../utils/autocomplete')
const { formatTime } = require('../../utils/utils')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('playlist')
        .setDescription('Manage your playlists')
        .addSubcommand((sub) =>
            sub
                .setName('create')
                .setDescription('Create a new playlist')
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setDescription('Name of the playlist')
                        .setRequired(true)
                        .setMaxLength(100)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('load')
                .setDescription('Load a playlist into the queue')
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setDescription('Name of the playlist')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('addcurrent')
                .setDescription('Add current track to a playlist')
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setDescription('Name of the playlist')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('addqueue')
                .setDescription(
                    'Add all tracks from current queue to a playlist'
                )
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setDescription('Name of the playlist')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('add')
                .setDescription('Add a track or playlist to your playlist')
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setDescription('Name of your playlist')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addStringOption((opt) =>
                    opt
                        .setName('query')
                        .setDescription('Track URL or search query')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('remove')
                .setDescription('Remove a track from your playlist')
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setDescription('Name of the playlist')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addIntegerOption((opt) =>
                    opt
                        .setName('position')
                        .setDescription('Position of the track to remove')
                        .setRequired(true)
                        .setMinValue(1)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('view')
                .setDescription('View tracks in a playlist')
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setDescription('Name of the playlist')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((sub) =>
            sub.setName('list').setDescription('List all your playlists')
        )
        .addSubcommand((sub) =>
            sub
                .setName('delete')
                .setDescription('Delete a playlist')
                .addStringOption((opt) =>
                    opt
                        .setName('name')
                        .setDescription('Name of the playlist')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        ),

    async autocomplete(interaction) {
        const focused = interaction.options.getFocused(true)
        const subcommand = interaction.options.getSubcommand()

        if (focused.name === 'name') {
            const playlists = await Playlist.find({
                userId: interaction.user.id,
            }).limit(25)
            // Choice names/values clamped to Discord's 1-100 char limit.
            return respondSafe(
                interaction,
                playlists
                    .filter((p) =>
                        (p?.name ?? '')
                            .toLowerCase()
                            .includes((focused.value ?? '').toLowerCase())
                    )
                    .map((p) => storedPlaylistChoice(p))
            )
        }

        if (subcommand === 'add' && focused.name === 'query') {
            if (!focused.value.trim()) {
                return respondSafe(interaction, [
                    {
                        name: 'Start typing to search for songs...',
                        value: 'start_typing',
                    },
                ])
            }

            try {
                // Never create a player from autocomplete.
                const results = await searchTracks(
                    interaction.client,
                    interaction.guildId,
                    {
                        query: focused.value,
                        source: 'spsearch',
                    }
                )

                if (!results?.tracks?.length) {
                    return respondSafe(interaction, [
                        {
                            name: 'No results found',
                            value: 'no_results',
                        },
                    ])
                }

                if (results.loadType === 'playlist') {
                    return respondSafe(
                        interaction,
                        playlistChoice(
                            results.playlist,
                            results.tracks.length,
                            focused.value
                        )
                    )
                }

                return respondSafe(interaction, trackChoices(results.tracks))
            } catch (error) {
                console.error('[playlist autocomplete] search failed:', error)
                return respondSafe(interaction, [
                    {
                        name: 'Error searching tracks',
                        value: 'error',
                    },
                ])
            }
        }
    },

    async execute(interaction) {
        await interaction.deferReply()
        const subcommand = interaction.options.getSubcommand()

        try {
            switch (subcommand) {
                case 'create': {
                    const name = interaction.options.getString('name')
                    if (!name?.trim() || name.length > 100) {
                        return await editReplyAction(interaction, {
                            color: 'error',
                            description:
                                'Playlist names must be between 1 and 100 characters.',
                        })
                    }
                    try {
                        await Playlist.create({
                            userId: interaction.user.id,
                            name,
                            tracks: [],
                        })
                    } catch (error) {
                        if (error?.code === 11000) {
                            return replyError(
                                interaction,
                                `You already have a playlist called **${name}**.`
                            )
                        }
                        throw error
                    }

                    return await editReplyAction(interaction, {
                        color: 'warn',
                        title: '🎵 Playlist Created',
                        description: `Successfully created playlist: **${name}**`,
                        fields: [
                            {
                                name: '📑 Tracks',
                                value: '`0 tracks`',
                            },
                        ],
                    })
                }

                case 'load': {
                    const name = interaction.options.getString('name')
                    const playlist = await findPlaylist(
                        interaction.user.id,
                        name
                    )

                    if (!playlist) {
                        return replyError(interaction, 'Playlist not found!')
                    }

                    if (!playlist.tracks.length) {
                        return replyError(
                            interaction,
                            `**${playlist.name}** has no tracks yet.`
                        )
                    }

                    const joinError = voiceJoinError(interaction)
                    if (joinError) return replyError(interaction, joinError)

                    let player = interaction.client.lavalink.players.get(
                        interaction.guild.id
                    )
                    if (player) {
                        const vcError = sameVoiceError(interaction, player)
                        if (vcError) return replyError(interaction, vcError)
                    } else {
                        player = interaction.client.lavalink.createPlayer({
                            guildId: interaction.guild.id,
                            voiceChannelId: interaction.member.voice.channelId,
                            textChannelId: interaction.channelId,
                            selfDeaf: true,
                        })
                        await applyDefaultVolume(interaction, player).catch(
                            () => {}
                        )
                    }
                    if (!player.connected) await player.connect()

                    await editReplyAction(interaction, {
                        color: 'music',
                        title: '📃 Loading playlist',
                        description: `Loading **${playlist.tracks.length}** tracks from **${playlist.name}**…`,
                    })

                    let loaded = 0
                    for (const track of playlist.tracks) {
                        const result = await player
                            .search(
                                { query: track.uri, source: 'spsearch' },
                                interaction.member
                            )
                            .catch(() => null)
                        const found = result?.tracks?.[0]
                        if (!found) continue
                        found.userData = { requester: interaction.member }
                        await player.queue.add(found)
                        loaded++
                        // Start as soon as the first track resolves instead of after the whole list.
                        if (!player.playing && !player.paused)
                            await player.play()
                    }

                    const total = playlist.tracks.reduce(
                        (acc, t) => acc + (t.duration || 0),
                        0
                    )
                    return editReplyAction(interaction, {
                        color: loaded ? 'music' : 'error',
                        title: loaded
                            ? '📃 Playlist loaded'
                            : '❌ Nothing loaded',
                        description: `**${playlist.name}** · **${loaded}/${playlist.tracks.length}** tracks · **${formatTime(total)}**`,
                    })
                }

                case 'addcurrent': {
                    const name = interaction.options.getString('name')
                    const player = interaction.client.lavalink.players.get(
                        interaction.guild.id
                    )

                    if (!player?.queue?.current) {
                        return replyError(
                            interaction,
                            'Nothing is playing right now!'
                        )
                    }

                    const playlist = await findPlaylist(
                        interaction.user.id,
                        name
                    )

                    if (!playlist) {
                        return replyError(interaction, 'Playlist not found!')
                    }

                    const track = player.queue.current
                    playlist.tracks.push({
                        title: track.info.title,
                        uri: track.info.uri,
                        author: track.info.author,
                        duration: track.info.duration,
                        artworkUrl: track.info.artworkUrl,
                    })
                    await playlist.save()

                    return await editReplyAction(interaction, {
                        color: 'warn',
                        title: '🎵 Track Added to Playlist',
                        description: `Added track to playlist: **${name}**`,
                        thumbnailUrl: track.info.artworkUrl,
                        fields: [
                            {
                                name: '🎵 Track',
                                value: `[${track.info.title}](${track.info.uri})`,
                            },
                            {
                                name: '👤 Artist',
                                value: `\`${track.info.author}\``,
                            },
                            {
                                name: '⌛ Duration',
                                value: `\`${formatTime(track.info.duration)}\``,
                            },
                            {
                                name: '📑 Playlist Tracks',
                                value: `\`${playlist.tracks.length} tracks\``,
                            },
                        ],
                    })
                }

                case 'addqueue': {
                    const name = interaction.options.getString('name')
                    const player = interaction.client.lavalink.players.get(
                        interaction.guild.id
                    )

                    if (!player?.queue?.current) {
                        return replyError(
                            interaction,
                            'Nothing is playing right now!'
                        )
                    }

                    const playlist = await findPlaylist(
                        interaction.user.id,
                        name
                    )

                    if (!playlist) {
                        return replyError(interaction, 'Playlist not found!')
                    }

                    playlist.tracks.push({
                        title: player.queue.current.info.title,
                        uri: player.queue.current.info.uri,
                        author: player.queue.current.info.author,
                        duration: player.queue.current.info.duration,
                        artworkUrl: player.queue.current.info.artworkUrl,
                    })

                    for (const track of player.queue.tracks) {
                        playlist.tracks.push({
                            title: track.info.title,
                            uri: track.info.uri,
                            author: track.info.author,
                            duration: track.info.duration,
                            artworkUrl: track.info.artworkUrl,
                        })
                    }

                    await playlist.save()

                    return await editReplyAction(interaction, {
                        color: 'warn',
                        title: '🎵 Queue Added to Playlist',
                        description: `Added **${player.queue.tracks.length + 1}** tracks to playlist: **${name}**`,
                        fields: [
                            {
                                name: '📑 Added Tracks',
                                value: `\`${player.queue.tracks.length + 1} tracks\``,
                            },
                            {
                                name: '📝 Total Tracks',
                                value: `\`${playlist.tracks.length} tracks\``,
                            },
                            {
                                name: '⌛ Total Duration',
                                value: `\`${formatTime(playlist.tracks.reduce((acc, track) => acc + track.duration, 0))}\``,
                            },
                        ],
                    })
                }

                case 'add': {
                    const name = interaction.options.getString('name')
                    const query = interaction.options.getString('query')

                    const playlist = await findPlaylist(
                        interaction.user.id,
                        name
                    )

                    if (!playlist) {
                        return replyError(interaction, 'Playlist not found!')
                    }

                    const results = await searchTracks(
                        interaction.client,
                        interaction.guild.id,
                        {
                            query,
                            source: 'spsearch',
                        }
                    )

                    if (!results?.tracks?.length) {
                        return replyError(interaction, 'No tracks found!')
                    }

                    if (results.loadType === 'playlist') {
                        for (const track of results.tracks) {
                            playlist.tracks.push({
                                title: track.info.title,
                                uri: track.info.uri,
                                author: track.info.author,
                                duration: track.info.duration,
                                artworkUrl: track.info.artworkUrl,
                            })
                        }
                        await playlist.save()
                        return replySuccess(
                            interaction,
                            `Added ${results.tracks.length} tracks from playlist to: ${name}`
                        )
                    } else {
                        const track = results.tracks[0]
                        playlist.tracks.push({
                            title: track.info.title,
                            uri: track.info.uri,
                            author: track.info.author,
                            duration: track.info.duration,
                            artworkUrl: track.info.artworkUrl,
                        })
                        await playlist.save()
                        return replySuccess(
                            interaction,
                            `Added "${track.info.title}" to playlist: ${name}`
                        )
                    }
                }

                case 'remove': {
                    const name = interaction.options.getString('name')
                    const position =
                        interaction.options.getInteger('position') - 1

                    const playlist = await findPlaylist(
                        interaction.user.id,
                        name
                    )

                    if (!playlist) {
                        return replyError(interaction, 'Playlist not found!')
                    }

                    if (position < 0 || position >= playlist.tracks.length) {
                        return replyError(
                            interaction,
                            'Invalid track position!'
                        )
                    }

                    const removedTrack = playlist.tracks.splice(position, 1)[0]
                    await playlist.save()

                    return await editReplyAction(interaction, {
                        color: 'warn',
                        title: '🎵 Track Removed from Playlist',
                        description: `Removed track from playlist: **${name}**`,
                        fields: [
                            {
                                name: '🎵 Removed Track',
                                value: `[${removedTrack.title}](${removedTrack.uri})`,
                            },
                            {
                                name: '📑 Remaining Tracks',
                                value: `\`${playlist.tracks.length} tracks\``,
                            },
                            {
                                name: '⌛ Track Duration',
                                value: `\`${formatTime(removedTrack.duration)}\``,
                            },
                        ],
                    })
                }

                case 'view': {
                    const name = interaction.options.getString('name')
                    const playlist = await findPlaylist(
                        interaction.user.id,
                        name
                    )

                    if (!playlist) {
                        return replyError(interaction, 'Playlist not found!')
                    }

                    const tracksPerPage = 10
                    const totalPages = Math.max(
                        1,
                        Math.ceil(playlist.tracks.length / tracksPerPage)
                    )
                    let currentPage = 1

                    const generateContainer = (page) => {
                        const start = (page - 1) * tracksPerPage
                        const end = start + tracksPerPage
                        const tracks = playlist.tracks.slice(start, end)

                        const totalDuration = playlist.tracks.reduce(
                            (acc, track) => acc + track.duration,
                            0
                        )

                        return buildContainer({
                            color: 'warn',
                            title: `🎵 Playlist: ${playlist.name}`,
                            description: tracks.length
                                ? tracks
                                      .map(
                                          (track, i) =>
                                              `\`${start + i + 1}.\` [${track.title}](${track.uri})\n` +
                                              `┗ 👤 \`${track.author}\` • ⌛ \`${formatTime(track.duration)}\``
                                      )
                                      .join('\n\n')
                                : 'No tracks in this playlist',
                            fields: [
                                {
                                    name: '📑 Total Tracks',
                                    value: `\`${playlist.tracks.length} tracks\``,
                                },
                                {
                                    name: '⌛ Total Duration',
                                    value: `\`${formatTime(totalDuration)}\``,
                                },
                            ],
                            footerText: `Page ${page}/${totalPages}`,
                            user: interaction.user,
                            client: interaction.client,
                        })
                    }

                    const buildPageRow = (page, disabled = false) =>
                        new ActionRowBuilder().addComponents(
                            new ButtonBuilder()
                                .setCustomId('prev')
                                .setEmoji('⬅️')
                                .setStyle(ButtonStyle.Secondary)
                                .setDisabled(disabled || page === 1),
                            new ButtonBuilder()
                                .setCustomId('next')
                                .setEmoji('➡️')
                                .setStyle(ButtonStyle.Secondary)
                                .setDisabled(disabled || page === totalPages)
                        )

                    const sendPage = (page, row) => {
                        const { containers, flags } = generateContainer(page)
                        if (row) {
                            containers[0].addActionRowComponents(row)
                        }
                        return { containers, flags }
                    }

                    const row = buildPageRow(currentPage)

                    const initialPayload = sendPage(
                        currentPage,
                        totalPages > 1 ? row : null
                    )
                    const message = await interaction.editReply({
                        components: initialPayload.containers,
                        flags: initialPayload.flags,
                    })

                    if (totalPages > 1) {
                        const collector =
                            message.createMessageComponentCollector({
                                filter: (i) =>
                                    i.user.id === interaction.user.id,
                                time: 60000,
                            })

                        collector.on('collect', async (buttonInteraction) => {
                            try {
                                if (!buttonInteraction.deferred) {
                                    await buttonInteraction.deferUpdate()
                                }

                                if (
                                    buttonInteraction.customId === 'prev' &&
                                    currentPage > 1
                                ) {
                                    currentPage--
                                } else if (
                                    buttonInteraction.customId === 'next' &&
                                    currentPage < totalPages
                                ) {
                                    currentPage++
                                }

                                const updatedRow = buildPageRow(currentPage)
                                const updatedPayload = sendPage(
                                    currentPage,
                                    updatedRow
                                )
                                await buttonInteraction.message.edit({
                                    components: updatedPayload.containers,
                                    flags: updatedPayload.flags,
                                })
                            } catch (error) {
                                console.error(
                                    'Error handling playlist view interaction:',
                                    error
                                )
                            }
                        })

                        collector.on('end', () => {
                            const disabledRow = buildPageRow(currentPage, true)
                            const endPayload = sendPage(
                                currentPage,
                                disabledRow
                            )
                            message
                                .edit({
                                    components: endPayload.containers,
                                    flags: endPayload.flags,
                                })
                                .catch(() => {})
                        })
                    }
                    break
                }

                case 'list': {
                    const playlists = await Playlist.find({
                        userId: interaction.user.id,
                    })

                    if (!playlists.length) {
                        return replyError(interaction, 'You have no playlists!')
                    }

                    return await editReplyAction(interaction, {
                        color: 'warn',
                        title: '📑 Your Playlists',
                        description: playlists
                            .map(
                                (p) =>
                                    `**${p.name}** - ${p.tracks.length} tracks`
                            )
                            .join('\n'),
                    })
                }

                case 'delete': {
                    const name = interaction.options.getString('name')
                    // Resolve with the legacy-name fallback first, then delete by id.
                    const found = await findPlaylist(interaction.user.id, name)
                    const playlist = found
                        ? await Playlist.findOneAndDelete({ _id: found._id })
                        : null

                    if (!playlist) {
                        return replyError(interaction, 'Playlist not found!')
                    }

                    return await editReplyAction(interaction, {
                        color: 'warn',
                        title: '🎵 Playlist Deleted',
                        description: `Successfully deleted playlist: **${name}**`,
                        fields: [
                            {
                                name: '📑 Deleted Tracks',
                                value: `\`${playlist.tracks.length} tracks\``,
                            },
                            {
                                name: '⌛ Total Duration',
                                value: `\`${formatTime(playlist.tracks.reduce((acc, track) => acc + track.duration, 0))}\``,
                            },
                        ],
                    })
                }
            }
        } catch (error) {
            console.error('Playlist command error:', error)
            return replyError(
                interaction,
                'An error occurred while processing the command.'
            )
        }
    },
}

/**
 * Look up one of the user's playlists by the submitted name.
 *
 * Falls back to a prefix match when the exact name is not found: playlist
 * names longer than 100 characters cannot be delivered through autocomplete
 * (Discord's choice-value limit), so the value arrives truncated. The
 * prefix fallback still resolves those legacy long-named playlists.
 */
async function findPlaylist(userId, name) {
    if (!name) return null
    // NOTE: returns a full mongoose Document (not .lean()) — the command's
    // subcommands call playlist.save() on the result.
    const exact = await Playlist.findOne({ userId, name })
    if (exact) return exact
    const escaped = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return Playlist.findOne({
        userId,
        name: { $regex: `^${escaped}` },
    })
}
