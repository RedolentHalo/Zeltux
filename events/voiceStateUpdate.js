const { Events } = require('discord.js')
const {
    handleVoiceStateUpdate: handleVoiceRooms,
} = require('../functions/voiceService')

// One VoiceStateUpdate listener covering both concerns that used to live in
// two separate files (events/voiceStateUpdate.js + events/ported/
// voiceStateUpdateRooms.js):
//   1. dynamic voice-room spawn/cleanup (join-to-create lobby)
//   2. the music player inactivity watchdog
module.exports = {
    name: Events.VoiceStateUpdate,

    async execute(oldState, newState) {
        const guild = newState.guild ?? oldState.guild
        if (!guild) return
        const client = newState.client ?? oldState.client

        // --- Dynamic voice rooms (join-to-create lobby) ---
        await handleVoiceRooms(oldState, newState, client).catch((err) =>
            console.error('[voiceRooms] spawn/cleanup failed:', err.message)
        )

        // --- Music player inactivity watchdog ---
        const player = client.lavalink?.players.get(guild.id)
        if (!player) return

        // Bot was disconnected from voice: tear the player down.
        if (newState.id === client.user.id && !newState.channelId) {
            await player.destroy().catch(() => {})
            return
        }

        const humans = (channelId) =>
            guild.channels.cache
                .get(channelId)
                ?.members.filter((m) => !m.user.bot).size ?? 0

        if (humans(player.voiceChannelId) > 0) {
            clearTimeout(player.inactivityTimeout)
            player.inactivityTimeout = null
            return
        }

        // Already counting down — don't stack another timer per voice event.
        if (player.inactivityTimeout) return

        player.inactivityTimeout = setTimeout(async () => {
            player.inactivityTimeout = null
            // Someone came back, or this player was already replaced/destroyed.
            if (client.lavalink.players.get(guild.id) !== player) return
            if (humans(player.voiceChannelId) > 0) return

            const textChannel = guild.channels.cache.get(player.textChannelId)
            await player.destroy().catch(() => {})
            await textChannel
                ?.send(
                    '👋 Left the voice channel after 3 minutes without listeners.'
                )
                .catch(() => {})
        }, 180_000)
    },
}
