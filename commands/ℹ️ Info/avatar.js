// /avatar — full-size avatar with download links. Works anywhere (user-installable):
// the server-avatar option only applies when used inside a server.
const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    MessageFlags,
} = require('discord.js')
const { buildContainer } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('avatar')
        .setDescription("Show someone's avatar in full size")
        .addUserOption((o) =>
            o.setName('user').setDescription('Whose avatar (defaults to you)')
        )
        .addBooleanOption((o) =>
            o
                .setName('server')
                .setDescription('Show their server avatar if they have one')
        ),

    async execute(interaction) {
        const user = interaction.options.getUser('user') ?? interaction.user
        const member = interaction.inGuild()
            ? (interaction.options.getMember('user') ??
              (user.id === interaction.user.id ? interaction.member : null))
            : null
        const serverAvatar =
            interaction.options.getBoolean('server') && member?.avatar
                ? member
                : null
        const source = serverAvatar ?? user
        const hash = serverAvatar ? member.avatar : user.avatar
        const animated = Boolean(hash?.startsWith('a_'))
        const url = (ext) =>
            source.displayAvatarURL({
                extension: ext,
                size: 4096,
                forceStatic: ext !== 'gif',
            })

        const { containers } = buildContainer({
            color: 'brand',
            title: `🖼️ ${member?.displayName ?? user.globalName ?? user.username}${serverAvatar ? ' · server avatar' : ''}`,
            imageUrl: url(animated ? 'gif' : 'png'),
            footerText: hash ? null : 'Default Discord avatar',
        })
        const links = new ActionRowBuilder().addComponents(
            ['png', 'webp', ...(animated ? ['gif'] : [])].map((ext) =>
                new ButtonBuilder()
                    .setStyle(ButtonStyle.Link)
                    .setLabel(ext.toUpperCase())
                    .setURL(url(ext))
            )
        )
        await interaction.reply({
            components: [...containers, links],
            flags: MessageFlags.IsComponentsV2,
        })
    },
}
