const {
    SlashCommandBuilder,
    ChannelType,
    PermissionFlagsBits,
    ModalBuilder,
    ActionRowBuilder,
    TextInputBuilder,
    TextInputStyle,
} = require('discord.js')
const { replyAction, replyError } = require('../../utils/embeds')
const Welcome = require('../../models/welcome')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('welcome')
        .setDescription('Configure the welcome system')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .setDMPermission(false)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('toggle')
                .setDescription('Enable or disable the welcome system')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('description')
                .setDescription('Set the custom welcome message description')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('setchannel')
                .setDescription('Set the welcome channel')
                .addChannelOption((option) =>
                    option
                        .setName('channel')
                        .setDescription('The channel to send welcome messages')
                        .setRequired(true)
                        .addChannelTypes(
                            ChannelType.GuildText,
                            ChannelType.GuildAnnouncement
                        )
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('test')
                .setDescription('Preview the current welcome message')
        ),

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return replyError(
                interaction,
                'The welcome system can only be configured in a server.'
            )
        }
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.Administrator
            )
        ) {
            return replyError(
                interaction,
                'You need the `Administrator` permission to manage the welcome system.'
            )
        }
        const { options, guild, user } = interaction
        const serverId = guild.id
        const subcommand = options.getSubcommand()

        if (subcommand === 'toggle') {
            // Atomic flip + upsert (old new()+save() raced on the unique serverId).
            const welcome = await Welcome.findOneAndUpdate(
                { serverId },
                [
                    {
                        $set: {
                            enabled: {
                                $not: [{ $ifNull: ['$enabled', false] }],
                            },
                        },
                    },
                ],
                { upsert: true, new: true }
            ).lean()
            return replyAction(interaction, {
                color: welcome.enabled ? 'success' : 'error',
                title: welcome.enabled
                    ? '👋 Welcome messages enabled'
                    : '👋 Welcome messages disabled',
                description: welcome.enabled
                    ? welcome.channelId
                        ? `Posting in <#${welcome.channelId}>.`
                        : 'Set a channel with `/welcome setchannel`.'
                    : undefined,
                ephemeral: false,
            })
        }

        // Channel / message / preview work before the system is switched on,
        // so admins can set everything up first and enable it last.
        const welcome = (await Welcome.findOne({ serverId }).lean()) ?? {
            serverId,
            enabled: false,
        }

        if (subcommand === 'description') {
            // Modal instead of a 5-minute channel message collector (which
            // needed MessageContent and ate the admin's next chat message).
            const modalId = `welcome_description:${interaction.id}`
            const modal = new ModalBuilder()
                .setCustomId(modalId)
                .setTitle('Welcome message')
                .addComponents(
                    new ActionRowBuilder().addComponents(
                        new TextInputBuilder()
                            .setCustomId('description')
                            .setLabel('Message')
                            .setStyle(TextInputStyle.Paragraph)
                            .setRequired(true)
                            .setMaxLength(1000)
                            .setPlaceholder(
                                'Welcome {member} to {server}! You are member #{membercount}.'
                            )
                            .setValue(
                                (
                                    welcome.description ||
                                    'Welcome {member} to {server}'
                                ).slice(0, 1000)
                            )
                    )
                )
            await interaction.showModal(modal)

            const submit = await interaction
                .awaitModalSubmit({
                    filter: (i) =>
                        i.customId === modalId && i.user.id === user.id,
                    time: 300_000,
                })
                .catch(() => null)
            if (!submit) return // closed / timed out — nothing to answer

            const description = submit.fields
                .getTextInputValue('description')
                .trim()
            await Welcome.updateOne(
                { serverId },
                { $set: { description } },
                { upsert: true }
            )
            return replyAction(submit, {
                color: 'success',
                title: '👋 Welcome message updated',
                description,
                footerText:
                    'Placeholders: {member} {server} {serverid} {userid} {joindate} {accountage} {membercount} {serverage}',
                ephemeral: true,
            })
        }

        if (subcommand === 'setchannel') {
            const channel = interaction.options.getChannel('channel')
            const me = guild.members.me
            const perms = me ? channel.permissionsFor(me) : null
            const needed = [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.EmbedLinks,
                PermissionFlagsBits.AttachFiles,
            ]
            if (!perms?.has(needed)) {
                return replyError(
                    interaction,
                    `I can't post welcome cards in ${channel}. I need **View Channel**, **Send Messages**, **Embed Links** and **Attach Files** there.`
                )
            }
            await Welcome.updateOne(
                { serverId },
                { $set: { channelId: channel.id } },
                { upsert: true }
            )

            return replyAction(interaction, {
                color: 'success',
                title: '👋 Welcome channel set',
                description: `New members will be greeted in ${channel}.`,
                ephemeral: true,
            })
        }

        if (subcommand === 'test') {
            // Render the real card (same code path as a real join), shown only to you.
            await interaction.deferReply({ ephemeral: true })
            const { sendWelcomeCard } = require('../../events/guildMemberAdd')
            const member =
                interaction.member ?? (await guild.members.fetch(user.id))
            try {
                await sendWelcomeCard(member, {
                    welcomeData: welcome,
                    deliver: (payload) =>
                        interaction.editReply({
                            ...payload,
                            allowedMentions: { parse: [] },
                        }),
                })
            } catch (error) {
                console.error('[welcome test] render failed:', error)
                return replyAction(interaction, {
                    color: 'error',
                    description:
                        '❌  Could not render the welcome card. Check the logs.',
                })
            }
            if (!welcome.enabled || !welcome.channelId) {
                await interaction
                    .followUp({
                        content: `-# Preview only — the welcome card is ${welcome.enabled ? 'on' : '**off**'} and the channel is ${welcome.channelId ? `<#${welcome.channelId}>` : '**not set**'}.`,
                        ephemeral: true,
                    })
                    .catch(() => {})
            }
            return
        }
    },
}
