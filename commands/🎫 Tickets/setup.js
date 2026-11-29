const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ChannelType,
    InteractionContextType,
} = require('discord.js')
const { replyError, replyAction } = require('../../utils/embeds')
const TicketSettings = require('../../models/TicketSettings')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('ticketsetup')
        .setDescription('Configure the ticket system')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setContexts(InteractionContextType.Guild)
        .addRoleOption((option) =>
            option
                .setName('support_role')
                .setDescription('Role that can see tickets')
                .setRequired(true)
        )
        .addChannelOption((option) =>
            option
                .setName('category')
                .setDescription('Category for tickets')
                .addChannelTypes(ChannelType.GuildCategory)
                .setRequired(true)
        )
        .addChannelOption((option) =>
            option
                .setName('logs')
                .setDescription('Channel for ticket logs')
                .addChannelTypes(
                    ChannelType.GuildText,
                    ChannelType.GuildAnnouncement
                )
                .setRequired(true)
        )
        .addIntegerOption((option) =>
            option
                .setName('limit')
                .setDescription('Maximum tickets per user')
                .setMinValue(1)
                .setMaxValue(10)
                .setRequired(false)
        )
        .addStringOption((option) =>
            option
                .setName('welcome_message')
                .setDescription(
                    'Custom ticket welcome text. Supports {user} and {category}'
                )
                .setMaxLength(1500)
                .setRequired(false)
        )
        .addBooleanOption((option) =>
            option
                .setName('require_reason')
                .setDescription(
                    'Ask users for a reason when they open a ticket (recommended)'
                )
                .setRequired(false)
        ),

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.Administrator
            )
        ) {
            return replyError(
                interaction,
                'You need the **Administrator** permission to set up tickets.'
            )
        }
        const supportRole = interaction.options.getRole('support_role')
        const category = interaction.options.getChannel('category')
        const logs = interaction.options.getChannel('logs')
        const limit = interaction.options.getInteger('limit')
        const welcomeMessage = interaction.options.getString('welcome_message')
        const requireReason = interaction.options.getBoolean('require_reason')

        // Catch the permission problems now instead of on the first ticket.
        const me = interaction.guild.members.me
        const missingCategory =
            category
                .permissionsFor(me)
                ?.missing([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.ManageChannels,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.ReadMessageHistory,
                    PermissionFlagsBits.AttachFiles,
                    PermissionFlagsBits.EmbedLinks,
                ]) ?? []
        const missingLogs =
            logs
                .permissionsFor(me)
                ?.missing([
                    PermissionFlagsBits.ViewChannel,
                    PermissionFlagsBits.SendMessages,
                    PermissionFlagsBits.AttachFiles,
                ]) ?? []
        if (missingCategory.length || missingLogs.length) {
            return replyError(
                interaction,
                [
                    'I’m missing permissions, so tickets would fail:',
                    missingCategory.length
                        ? `> ${category}: **${missingCategory.join(', ')}**`
                        : null,
                    missingLogs.length
                        ? `> ${logs}: **${missingLogs.join(', ')}**`
                        : null,
                ]
                    .filter(Boolean)
                    .join('\n')
            )
        }

        try {
            // Options left out keep their current value on a re-run (a new
            // setup gets the defaults) instead of being reset.
            const set = {
                enabled: true,
                categoryId: category.id,
                logChannelId: logs.id,
                supportRoleIds: [supportRole.id],
            }
            const setOnInsert = {}
            if (limit != null) set.ticketLimit = limit
            if (welcomeMessage) set.welcomeMessage = welcomeMessage
            if (requireReason != null) set.requireReason = requireReason
            else setOnInsert.requireReason = true

            const settings = await TicketSettings.findOneAndUpdate(
                { guildId: interaction.guildId },
                { $set: set, $setOnInsert: setOnInsert },
                { upsert: true, new: true, setDefaultsOnInsert: true }
            )

            return replyAction(interaction, {
                color: 'success',
                title: '🎫 Tickets configured',
                description:
                    'Next: add categories with `/ticketcategory add`, then post a panel with `/createpanel`.',
                fields: [
                    {
                        name: 'Support role',
                        value: `${supportRole}`,
                        inline: true,
                    },
                    { name: 'Category', value: `${category}`, inline: true },
                    { name: 'Logs', value: `${logs}`, inline: true },
                    {
                        name: 'Limit per user',
                        value: `**${settings.ticketLimit}**`,
                        inline: true,
                    },
                    {
                        name: 'Reason required',
                        value: settings.requireReason ? '**Yes**' : '**No**',
                        inline: true,
                    },
                ],
            })
        } catch (error) {
            console.error('[ticketsetup]', error)
            return replyError(
                interaction,
                'Something went wrong while saving the ticket settings.'
            )
        }
    },
}
