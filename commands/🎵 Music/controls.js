const { SlashCommandBuilder } = require('discord.js')
const {
    attemptSkip,
    requireDJOrSolo,
    applyDefaultVolume,
    voiceJoinError,
    sameVoiceError,
} = require('../../utils/musicAccess')
const {
    replySuccess,
    replyError,
    replyInfo,
    replyWarn,
    formatDuration,
} = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('controls')
        .setDescription('Basic playback controls')
        .addSubcommand((subcommand) =>
            subcommand.setName('join').setDescription('Join the VC')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('pause')
                .setDescription('Pause the current track')
        )
        .addSubcommand((subcommand) =>
            subcommand.setName('resume').setDescription('Resume playback')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('skip')
                .setDescription('Skip to the next track (DJ or vote when busy)')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('stop')
                .setDescription(
                    'Stop playback and clear the queue (DJ when busy)'
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('leave')
                .setDescription('Leave the voice channel (DJ when busy)')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('shuffle')
                .setDescription('Randomize the Queue Order (DJ when busy)')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('seek')
                .setDescription('Go to the desired position of the song')
                .addStringOption((option) =>
                    option
                        .setName('time')
                        .setDescription('Time you want to seek to')
                        .setMaxLength(12)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('volume')
                .setDescription(
                    'Changes the volume of the player (DJ when busy)'
                )
                .addIntegerOption((option) =>
                    option
                        .setName('set')
                        .setDescription('Volume')
                        .setRequired(true)
                        .setMaxValue(100)
                        .setMinValue(0)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('skipto')
                .setDescription(
                    'Skips to the specific song in the queue (DJ when busy)'
                )
                .addIntegerOption((option) =>
                    option
                        .setName('position')
                        .setDescription('The position you want to skip to')
                        .setRequired(true)
                        .setMinValue(1)
                )
        ),
    async execute(interaction) {
        const client = interaction.client
        const player = client.lavalink.players.get(interaction.guild.id)
        const subcommand = interaction.options.getSubcommand()

        if (subcommand === 'join') {
            if (player) {
                return replyInfo(
                    interaction,
                    `🎧 I'm already in <#${player.voiceChannelId}>.`
                )
            }
            const joinError = voiceJoinError(interaction)
            if (joinError) return replyError(interaction, joinError)
            const newPlayer = client.lavalink.createPlayer({
                guildId: interaction.guild.id,
                voiceChannelId: interaction.member.voice.channelId,
                textChannelId: interaction.channelId,
                selfDeaf: true,
            })
            await newPlayer.connect()
            // Guild default volume (set with /musicsettings volume).
            await applyDefaultVolume(interaction, newPlayer)
            return replySuccess(
                interaction,
                `🎵 Joined <#${newPlayer.voiceChannelId}>.`,
                { ephemeral: false }
            )
        }

        if (!player) return replyError(interaction, 'Nothing is playing!')
        const vcError = sameVoiceError(interaction, player)
        if (vcError) return replyError(interaction, vcError)

        // DJ-only when others are listening; replies and returns false when denied.
        const djGate = async () => {
            const gate = await requireDJOrSolo(interaction, player)
            if (!gate.allowed) await replyWarn(interaction, gate.reason)
            return gate.allowed
        }
        const done = (text) =>
            replySuccess(interaction, text, { ephemeral: false })

        switch (subcommand) {
            case 'pause':
                if (player.paused)
                    return replyInfo(interaction, 'Already paused.')
                await player.pause()
                return done('⏸️ Paused')

            case 'resume':
                if (!player.paused)
                    return replyInfo(interaction, 'Already playing.')
                await player.resume()
                return done('▶️ Resumed')

            case 'skip': {
                if (!player.queue.current)
                    return replyError(interaction, 'Nothing is playing!')
                // DJs and solo listeners skip instantly; everyone else starts
                // (or joins) a vote when the voice channel is busy.
                const result = await attemptSkip(interaction, player)
                if (result.skipped) return done('⏭️ Skipped')
                return replyInfo(
                    interaction,
                    result.reply ?? '🗳️ Vote counted.',
                    { ephemeral: false }
                )
            }

            case 'skipto': {
                const skipPos = interaction.options.getInteger('position')
                if (!player.queue.tracks.length)
                    return replyError(interaction, 'Queue is empty!')
                if (player.queue.tracks.length < skipPos) {
                    return replyError(
                        interaction,
                        `The queue only has **${player.queue.tracks.length}** tracks.`
                    )
                }
                // Jumping deep into the queue reshapes the whole session —
                // reserve it for DJs when others are listening.
                if (!(await djGate())) return
                await player.skip(skipPos)
                return done(`⏭️ Skipped to **#${skipPos}**`)
            }

            case 'stop':
                if (!(await djGate())) return
                await player.stopPlaying()
                return done('⏹️ Stopped and cleared the queue')

            case 'leave':
                if (!(await djGate())) return
                await player.destroy()
                return done('👋 Left the voice channel')

            case 'shuffle':
                if (!player.queue.tracks.length)
                    return replyError(interaction, 'Queue is empty!')
                if (!(await djGate())) return
                await player.queue.shuffle()
                return done('🔀 Queue shuffled')

            case 'volume': {
                const vol = interaction.options.getInteger('set')
                if (!(await djGate())) return
                await player.setVolume(vol)
                return done(`🔊 Volume set to **${vol}%**`)
            }

            case 'seek': {
                const current = player.queue.current
                if (!current)
                    return replyError(interaction, 'Nothing is playing!')
                if (current.info.isStream || !current.info.isSeekable) {
                    return replyError(
                        interaction,
                        "This track can't be seeked."
                    )
                }
                if (!(await djGate())) return

                const timeInput = (
                    interaction.options.getString('time') ?? ''
                ).trim()
                const parts = timeInput.split(':').map(Number)
                if (
                    !timeInput ||
                    parts.length > 3 ||
                    parts.some((n) => !Number.isFinite(n) || n < 0)
                ) {
                    return replyError(
                        interaction,
                        'Invalid time format. Use `hh:mm:ss`, `mm:ss`, or `ss`.'
                    )
                }
                const seekTime =
                    parts.reduce((acc, n) => acc * 60 + n, 0) * 1000
                const trackDuration = current.info.duration
                if (seekTime > trackDuration) {
                    return replyError(
                        interaction,
                        `Seek time is out of range. The track is **${formatDuration(trackDuration / 1000)}** long.`
                    )
                }

                await player.seek(seekTime)
                return done(
                    `⏩ Seeked to **${formatDuration(seekTime / 1000)}**`
                )
            }
        }
    },
}
