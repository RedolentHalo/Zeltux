// commands/🪛 Utility/slowmode.js
const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
    InteractionContextType,
} = require('discord.js')
const { replySuccess, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('slowmode')
        .setDescription('Set or disable slowmode cooldown for a channel')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
        .setContexts(InteractionContextType.Guild)
        .addIntegerOption((o) =>
            o
                .setName('seconds')
                .setDescription(
                    'Cooldown in seconds (0 to disable, max 21600 = 6 hours)'
                )
                .setRequired(true)
                .setMinValue(0)
                .setMaxValue(21600)
        )
        .addChannelOption((o) =>
            o
                .setName('channel')
                .setDescription('Target text channel (defaults to current)')
                .addChannelTypes(
                    ChannelType.GuildText,
                    ChannelType.GuildAnnouncement
                )
        ),

    async execute(interaction) {
        if (!interaction.inCachedGuild()) {
            return replyError(
                interaction,
                'This command only works in servers the bot is in.'
            )
        }
        const seconds = interaction.options.getInteger('seconds')
        const target =
            interaction.options.getChannel('channel') ?? interaction.channel
        if (!target?.setRateLimitPerUser) {
            return replyError(
                interaction,
                'Slowmode can only be set on text channels.'
            )
        }
        // Per-channel checks: overwrites can grant/deny Manage Channels per channel.
        if (
            !target
                .permissionsFor(interaction.member)
                ?.has(PermissionFlagsBits.ManageChannels)
        ) {
            return replyError(
                interaction,
                `You need **Manage Channels** in <#${target.id}>.`
            )
        }
        if (
            !target
                .permissionsFor(interaction.client.user)
                ?.has(PermissionFlagsBits.ManageChannels)
        ) {
            return replyError(
                interaction,
                `I need **Manage Channels** in <#${target.id}>.`
            )
        }
        try {
            await target.setRateLimitPerUser(
                seconds,
                `Slowmode set by ${interaction.user.id}`
            )
        } catch (err) {
            return replyError(
                interaction,
                `Could not update slowmode: ${err.message}`
            )
        }
        const msg =
            seconds === 0
                ? `Slowmode disabled in <#${target.id}>.`
                : `Slowmode in <#${target.id}> set to **${seconds}s** per message.`
        return replySuccess(interaction, msg)
    },
}
