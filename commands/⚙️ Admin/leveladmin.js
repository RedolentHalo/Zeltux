const {
    SlashCommandBuilder,
    ChannelType,
    PermissionFlagsBits,
} = require('discord.js')
const { replyAction, replyError } = require('../../utils/embeds')
const { LevelRoles, MemberData } = require('../../models/Level')
const leveling = require('../../utils/leveling')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('leveladmin')
        .setDescription('Manage the level system')
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('addlevelrole')
                .setDescription('Add a role to be given at a specific level')
                .addIntegerOption((option) =>
                    option
                        .setName('level')
                        .setDescription('Level to assign the role at')
                        .setMinValue(1)
                        .setMaxValue(1000)
                        .setRequired(true)
                )
                .addRoleOption((option) =>
                    option
                        .setName('role')
                        .setDescription('Role to assign')
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('removelevelrole')
                .setDescription('Remove a role assigned at a specific level')
                .addIntegerOption((option) =>
                    option
                        .setName('level')
                        .setDescription('Level to remove the role from')
                        .setMinValue(1)
                        .setMaxValue(1000)
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('addlevel')
                .setDescription('Add a level to a user')
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to add a level to')
                        .setRequired(true)
                )
                .addIntegerOption((option) =>
                    option
                        .setName('level')
                        .setDescription('Level to add')
                        .setMinValue(1)
                        .setMaxValue(1000)
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('setlevel')
                .setDescription("Set a user's level")
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to set the level for')
                        .setRequired(true)
                )
                .addIntegerOption((option) =>
                    option
                        .setName('level')
                        .setDescription('Level to set')
                        .setMinValue(1)
                        .setMaxValue(1000)
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('removelevel')
                .setDescription('Remove a level from a user')
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to remove a level from')
                        .setRequired(true)
                )
                .addIntegerOption((option) =>
                    option
                        .setName('level')
                        .setDescription('Level to remove')
                        .setMinValue(1)
                        .setMaxValue(1000)
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('setlevelupchannel')
                .setDescription('Set the channel for level-up announcements')
                .addChannelOption((option) =>
                    option
                        .setName('channel')
                        .setDescription('The channel to send announcements')
                        .addChannelTypes(ChannelType.GuildText)
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('setxprate')
                .setDescription('Set the XP growth rate')
                .addNumberOption((option) =>
                    option
                        .setName('rate')
                        .setDescription('The XP rate multiplier (0.1 – 10)')
                        .setMinValue(0.1)
                        .setMaxValue(10)
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('toggle')
                .setDescription('Turn the level system on or off')
                .addStringOption((option) =>
                    option
                        .setName('state')
                        .setDescription('Turn the leveling system on or off')
                        .addChoices(
                            { name: 'on', value: 'on' },
                            { name: 'off', value: 'off' }
                        )
                        .setRequired(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('listlevelroles')
                .setDescription('List all level roles for this guild')
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('antispam')
                .setDescription(
                    'Configure XP anti-spam (view current values if nothing is given)'
                )
                .addIntegerOption((option) =>
                    option
                        .setName('cooldown')
                        .setDescription(
                            'Seconds between XP-awarding messages (3-600)'
                        )
                        .setMinValue(3)
                        .setMaxValue(600)
                )
                .addIntegerOption((option) =>
                    option
                        .setName('minlength')
                        .setDescription(
                            'Min characters a message needs to earn XP (0-500)'
                        )
                        .setMinValue(0)
                        .setMaxValue(500)
                )
                .addIntegerOption((option) =>
                    option
                        .setName('hourlycap')
                        .setDescription(
                            'Max XP-earning messages per hour (0 = unlimited)'
                        )
                        .setMinValue(0)
                        .setMaxValue(1000)
                )
                .addStringOption((option) =>
                    option
                        .setName('duplicates')
                        .setDescription('Do repeated messages earn XP?')
                        .addChoices(
                            { name: 'Block duplicates', value: 'block' },
                            { name: 'Allow duplicates', value: 'allow' }
                        )
                )
        ),
    botPermissions: [PermissionFlagsBits.ManageRoles],

    async execute(interaction) {
        if (
            !interaction.memberPermissions?.has(
                PermissionFlagsBits.Administrator
            )
        ) {
            return replyError(
                interaction,
                'You need the **Administrator** permission to manage levels.'
            )
        }

        const guild = interaction.guild
        const subcommand = interaction.options.getSubcommand()
        const settings = await leveling.getLevelSettings(guild.id)

        switch (subcommand) {
            case 'addlevelrole': {
                const level = interaction.options.getInteger('level')
                const role = interaction.options.getRole('role')
                const me = guild.members.me
                if (role.managed || role.id === guild.id) {
                    return replyError(
                        interaction,
                        `${role} is managed by Discord or an integration and can't be handed out.`
                    )
                }
                if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
                    return replyError(
                        interaction,
                        'I need the **Manage Roles** permission to give level rewards.'
                    )
                }
                if (me.roles.highest.comparePositionTo(role) <= 0) {
                    return replyError(
                        interaction,
                        `${role} is above my highest role. Drag my role above it in **Server Settings → Roles**, then try again.`
                    )
                }
                // Upsert: setting a reward for a level that already has one replaces
                // it (the old create() crashed on the unique guild+level index).
                const previous = await LevelRoles.findOneAndUpdate(
                    { guildId: guild.id, level },
                    { $set: { roleId: role.id } },
                    { upsert: true }
                ).lean()
                return replyAction(interaction, {
                    color: 'success',
                    title: '🏅 Level reward set',
                    description:
                        `${role} is now given at **Level ${level}**.` +
                        (previous && previous.roleId !== role.id
                            ? `\n-# Replaced <@&${previous.roleId}>.`
                            : '') +
                        '\n-# Members already past that level get it on their next level-up.',
                    ephemeral: false,
                })
            }

            case 'removelevelrole': {
                const level = interaction.options.getInteger('level')
                const { deletedCount } = await LevelRoles.deleteOne({
                    guildId: guild.id,
                    level,
                })
                if (!deletedCount)
                    return replyError(
                        interaction,
                        `There's no reward role set for **Level ${level}**.`
                    )
                return replyAction(interaction, {
                    color: 'success',
                    title: '🗑️ Level reward removed',
                    description: `**Level ${level}** no longer gives a role. Members keep roles they already have.`,
                    ephemeral: false,
                })
            }

            case 'addlevel':
            case 'setlevel':
            case 'removelevel': {
                const user = interaction.options.getUser('user')
                if (user.bot)
                    return replyError(interaction, "Bots don't earn XP.")
                const amount = interaction.options.getInteger('level')
                const current = await MemberData.findOne({
                    guildId: guild.id,
                    userId: user.id,
                }).lean()
                const before = current?.level ?? 1
                if (subcommand === 'removelevel' && before <= 1) {
                    return replyError(
                        interaction,
                        `**${user.username}** is already at Level 1.`
                    )
                }
                const after =
                    subcommand === 'setlevel'
                        ? amount
                        : subcommand === 'addlevel'
                          ? before + amount
                          : Math.max(1, before - amount)

                await interaction.deferReply()
                await leveling.setMemberLevel(
                    guild.id,
                    user.id,
                    after,
                    settings
                )
                // Keep reward roles consistent with the new level (adds missing,
                // removes rewards above it after a demotion).
                const member = await guild.members
                    .fetch(user.id)
                    .catch(() => null)
                if (member)
                    await leveling.syncLevelRoles(member, after, {
                        removeAbove: true,
                    })

                return replyAction(interaction, {
                    color: 'level',
                    title: '📈 Level updated',
                    description: `**${user.username}**: Level **${before}** → **${after}**`,
                    fields: [
                        {
                            name: 'XP progress',
                            value: 'reset to 0',
                            inline: true,
                        },
                        {
                            name: 'Reward roles',
                            value: member
                                ? 're-synced'
                                : 'synced when they rejoin',
                            inline: true,
                        },
                    ],
                    thumbnailUrl: user.displayAvatarURL({ size: 128 }),
                })
            }

            case 'setlevelupchannel': {
                const channel = interaction.options.getChannel('channel')
                const perms = channel.permissionsFor(guild.members.me)
                if (
                    !perms?.has([
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                    ])
                ) {
                    return replyError(
                        interaction,
                        `I can't post in ${channel}. Give me **View Channel** and **Send Messages** there.`
                    )
                }
                await leveling.updateLevelSettings(guild.id, {
                    levelUpChannelId: channel.id,
                })
                return replyAction(interaction, {
                    color: 'success',
                    title: '📣 Level-up channel set',
                    description: `Level-up announcements will be posted in ${channel}.`,
                    ephemeral: false,
                })
            }

            case 'setxprate': {
                const rate = interaction.options.getNumber('rate')
                await leveling.updateLevelSettings(guild.id, { xpRate: rate })
                return replyAction(interaction, {
                    color: 'success',
                    title: '⚡ XP rate updated',
                    description: `Members now earn **${rate}×** XP per message.`,
                    ephemeral: false,
                })
            }

            case 'toggle': {
                const enabled = interaction.options.getString('state') === 'on'
                await leveling.updateLevelSettings(guild.id, {
                    levelingEnabled: enabled,
                })
                return replyAction(interaction, {
                    color: enabled ? 'success' : 'neutral',
                    title: enabled
                        ? '✅ Leveling enabled'
                        : '⏸️ Leveling paused',
                    description: enabled
                        ? 'Members earn XP for chatting again.'
                        : 'No XP is awarded until you turn it back on. Existing levels are kept.',
                    ephemeral: false,
                })
            }

            case 'listlevelroles': {
                const rewards = await LevelRoles.find({ guildId: guild.id })
                    .sort({ level: 1 })
                    .lean()
                if (!rewards.length) {
                    return replyError(
                        interaction,
                        'No reward roles yet. Add one with `/leveladmin addlevelrole`.'
                    )
                }
                const me = guild.members.me
                const lines = rewards.map((r) => {
                    const role = guild.roles.cache.get(r.roleId)
                    const warn = !role
                        ? ' ⚠️ *deleted role*'
                        : me.roles.highest.comparePositionTo(role) <= 0
                          ? " ⚠️ *above my role — I can't give it*"
                          : ''
                    return `\`Lv ${String(r.level).padStart(3)}\`  ${role ? `<@&${role.id}>` : `\`${r.roleId}\``}${warn}`
                })
                return replyAction(interaction, {
                    color: 'level',
                    title: '🏅 Level rewards',
                    description: lines.join('\n'),
                    footerText: `${rewards.length} reward${rewards.length === 1 ? '' : 's'} · Leveling ${settings.levelingEnabled ? 'on' : 'off'}`,
                })
            }

            case 'antispam': {
                // All options optional: with none given it just shows the current setup.
                const updates = {}
                const cooldown = interaction.options.getInteger('cooldown')
                const minLength = interaction.options.getInteger('minlength')
                const hourlyCap = interaction.options.getInteger('hourlycap')
                const duplicatesChoice =
                    interaction.options.getString('duplicates')
                if (cooldown != null) updates.xpCooldownSeconds = cooldown
                if (minLength != null) updates.xpMinLength = minLength
                if (hourlyCap != null) updates.xpHourlyCap = hourlyCap
                if (duplicatesChoice != null)
                    updates.xpNoDuplicates = duplicatesChoice === 'block'

                const changed = Object.keys(updates).length > 0
                const view = changed
                    ? await leveling.updateLevelSettings(guild.id, updates)
                    : settings

                return replyAction(interaction, {
                    color: changed ? 'success' : 'info',
                    title: changed
                        ? '🛡️ XP anti-spam updated'
                        : '🛡️ XP anti-spam',
                    fields: [
                        {
                            name: 'Cooldown',
                            value: `one award per **${view.xpCooldownSeconds ?? 60}s**`,
                            inline: true,
                        },
                        {
                            name: 'Min length',
                            value: `**${view.xpMinLength ?? 5}** chars`,
                            inline: true,
                        },
                        {
                            name: 'Hourly cap',
                            value:
                                (view.xpHourlyCap ?? 45) === 0
                                    ? '**unlimited**'
                                    : `**${view.xpHourlyCap ?? 45}** msgs/hour`,
                            inline: true,
                        },
                        {
                            name: 'Repeated messages',
                            value:
                                (view.xpNoDuplicates ?? true)
                                    ? 'earn **nothing**'
                                    : 'earn **XP too**',
                        },
                    ],
                })
            }
        }
    },
}
