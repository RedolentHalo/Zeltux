const { Events } = require('discord.js')
const {
    getLogChannel,
    sendLog,
    userLine,
} = require('../../functions/logChannel')

module.exports = {
    name: Events.VoiceStateUpdate,
    once: false,
    async execute(oldState, newState) {
        const from = oldState.channelId
        const to = newState.channelId
        if (from === to) return // mute/deafen/stream toggles aren't logged

        const logChannel = await getLogChannel(newState.guild, 'voiceEvents')
        if (!logChannel) return

        // Channels are mentioned by ID: a deleted channel has no .name to read.
        let opts
        if (!from) {
            opts = {
                color: 'success',
                title: '🔊 Joined voice',
                fields: [{ name: 'Channel', value: `<#${to}>`, inline: true }],
            }
        } else if (!to) {
            opts = {
                color: 'error',
                title: '🔇 Left voice',
                fields: [
                    { name: 'Channel', value: `<#${from}>`, inline: true },
                ],
            }
        } else {
            opts = {
                color: 'info',
                title: '🔀 Switched voice',
                fields: [
                    { name: 'From', value: `<#${from}>`, inline: true },
                    { name: 'To', value: `<#${to}>`, inline: true },
                ],
            }
        }
        const user = newState.member?.user ?? oldState.member?.user
        await sendLog(logChannel, {
            ...opts,
            description: user ? userLine(user) : `<@${newState.id}>`,
            thumbnailUrl: user?.displayAvatarURL({ size: 128 }),
            footerText: `User ID: ${newState.id}`,
        })
    },
}
