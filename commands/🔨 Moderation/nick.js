const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyError, replySuccess } = require('../../utils/embeds')
const { checkTarget } = require('../../functions/caseService')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('nick')
        .setDescription("Change your or another user's nickname.")
        // Lowest bar (own nickname); changing others is checked at runtime.
        .setDefaultMemberPermissions(PermissionFlagsBits.ChangeNickname)
        .addUserOption((option) =>
            option
                .setName('user')
                .setDescription('The user to change the nickname for')
                .setRequired(true)
        )
        .addStringOption((option) =>
            option
                .setName('nickname')
                .setDescription('The new nickname')
                .setRequired(true)
                .setMaxLength(32)
        ),
    async execute(interaction) {
        const user = interaction.options.getUser('user') || interaction.user
        const nickname = interaction.options.getString('nickname')
        const self = user.id === interaction.user.id
        const needed = self
            ? PermissionFlagsBits.ChangeNickname
            : PermissionFlagsBits.ManageNicknames

        if (!interaction.memberPermissions?.has(needed)) {
            return replyError(
                interaction,
                `You need the \`${self ? 'Change Nickname' : 'Manage Nicknames'}\` permission for this.`
            )
        }
        if (
            !interaction.guild.members.me.permissions.has(
                PermissionFlagsBits.ManageNicknames
            )
        ) {
            return replyError(
                interaction,
                'I am missing the `Manage Nicknames` permission.'
            )
        }

        const member = await interaction.guild.members
            .fetch(user.id)
            .catch(() => null)
        if (!member)
            return replyError(interaction, 'That user is not in this server.')

        if (self) {
            if (!member.manageable) {
                return replyError(
                    interaction,
                    "I can't change your nickname — your highest role is equal to or above mine (or you own the server)."
                )
            }
        } else {
            const denied = checkTarget(
                interaction,
                member,
                'rename',
                member.manageable
            )
            if (denied) return replyError(interaction, denied)
        }

        try {
            await member.setNickname(nickname, `By ${interaction.user.tag}`)
        } catch (error) {
            console.error('[nick] Failed:', error)
            return replyError(
                interaction,
                `Failed to change the nickname: ${error.message}`
            )
        }
        return replySuccess(
            interaction,
            `Nickname for <@${user.id}> changed to **${nickname}**.`,
            { ephemeral: false }
        )
    },
}
