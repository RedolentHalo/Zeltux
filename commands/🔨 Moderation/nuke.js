const path = require('node:path')
const {
    SlashCommandBuilder,
    AttachmentBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
    MessageFlags,
    PermissionFlagsBits,
} = require('discord.js')
const { replyError, buildContainer } = require('../../utils/embeds')

const GIF_PATH = path.join(__dirname, '../../utils/nuke.gif')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('nuke')
        .setDescription(
            'Nuke the current text channel by cloning it and deleting the original.'
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels),
    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.ManageChannels
            )
        ) {
            return replyError(
                interaction,
                'You need the `Manage Channels` permission to nuke a channel.'
            )
        }
        const channel = interaction.channel

        if (channel?.type !== ChannelType.GuildText) {
            return replyError(
                interaction,
                'This command can only be used in text channels.'
            )
        }
        const me = channel.permissionsFor(interaction.guild.members.me)
        // Cloning copies permission overwrites, which needs Manage Permissions too.
        if (
            !me?.has([
                PermissionFlagsBits.ManageChannels,
                PermissionFlagsBits.ManageRoles,
            ])
        ) {
            return replyError(
                interaction,
                'I need the `Manage Channels` and `Manage Permissions` permissions in this channel.'
            )
        }

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setCustomId('nuke:confirm')
                .setLabel('Nuke it')
                .setStyle(ButtonStyle.Danger),
            new ButtonBuilder()
                .setCustomId('nuke:cancel')
                .setLabel('Cancel')
                .setStyle(ButtonStyle.Secondary)
        )
        const prompt = (opts) =>
            buildContainer({ color: 'warn', ...opts }).containers
        const response = await interaction.reply({
            components: [
                ...prompt({
                    title: '💣 Nuke this channel?',
                    description: `<#${channel.id}> will be **deleted** and replaced with an empty copy. All messages are lost. This can't be undone.`,
                }),
                row,
            ],
            flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
            withResponse: true,
        })

        const click = await response.resource.message
            .awaitMessageComponent({
                filter: (i) => i.user.id === interaction.user.id,
                time: 30_000,
            })
            .catch(() => null)

        if (click?.customId !== 'nuke:confirm') {
            const opts = click
                ? { color: 'neutral', description: 'Nuke cancelled.' }
                : {
                      color: 'neutral',
                      description: 'Nuke timed out — nothing was changed.',
                  }
            const payload = {
                components: buildContainer(opts).containers,
                flags: MessageFlags.IsComponentsV2,
            }
            return (
                click ? click.update(payload) : interaction.editReply(payload)
            ).catch(() => {})
        }

        await click
            .update({
                components: prompt({ description: '💣 Nuking…' }),
                flags: MessageFlags.IsComponentsV2,
            })
            .catch(() => {})

        let newChannel
        try {
            newChannel = await channel.clone({
                position: channel.rawPosition,
                reason: `Channel nuked by ${interaction.user.tag}`,
            })
            await channel.delete(`Channel nuked by ${interaction.user.tag}`)
        } catch (error) {
            console.error('[nuke] Failed:', error)
            // Don't leave a duplicate channel behind if the delete failed.
            if (newChannel)
                await newChannel
                    .delete('Nuke failed, removing clone')
                    .catch(() => {})
            return replyError(
                interaction,
                `Failed to nuke the channel: ${error.message}`
            ).catch(() => {})
        }

        // The original channel (and the ephemeral prompt) is gone; announce in the new one.
        const { containers, flags } = buildContainer({
            color: 'error',
            title: '💣 Channel nuked',
            imageUrl: 'attachment://nuke.gif',
            footerText: `Nuked by ${interaction.user.tag}`,
        })
        const nukeMessage = await newChannel
            .send({
                components: containers,
                files: [new AttachmentBuilder(GIF_PATH)],
                flags,
            })
            .catch((error) =>
                console.error('[nuke] Announce failed:', error.message)
            )
        if (nukeMessage)
            setTimeout(() => nukeMessage.delete().catch(() => {}), 30_000)
    },
}
