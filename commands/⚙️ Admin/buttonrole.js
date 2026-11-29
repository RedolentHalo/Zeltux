// commands/⚙️ Admin/buttonrole.js
// Self-assignable role panels, rebuilt.
//
// The old version ran an interactive channel wizard: it posted prompt after
// prompt into the chat, used channel.awaitMessages (which crashes with
// "first() of undefined" whenever someone let it time out), referenced an
// undefined maxButtonRoles variable, replied to its own modal twice (racing
// events/ButtonRole.js), and rendered every button into a single row — which
// the Discord API rejects above 5 buttons.
//
// Everything is now done with plain slash options:
//   /buttonrole create   <panel_name> <channel> [title] [description] [footer] [image_url] [color]
//   /buttonrole addbutton <panel_name> <label> <role> [emoji] [style]
//   /buttonrole send     <panel_name>
//   /buttonrole list
//   /buttonrole remove   <panel_name>

const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    ChannelType,
} = require('discord.js')
const ButtonRole = require('../../models/ButtonRole')
const {
    buildContainer,
    replyError,
    replySuccess,
    replyAction,
} = require('../../utils/embeds')
const { safeChoices, respondSafe } = require('../../utils/autocomplete')

const MAX_BUTTONS = 25
const MAX_PER_ROW = 5

const STYLE_CHOICES = [
    { name: 'Primary (blurple)', value: 'primary' },
    { name: 'Secondary (grey)', value: 'secondary' },
    { name: 'Success (green)', value: 'success' },
    { name: 'Danger (red)', value: 'danger' },
]

/** Stored style → ButtonStyle number. Docs store it as a String ("1"), legacy panels may hold "Primary". Never Link/Premium. */
function resolveStyle(stored) {
    const n = Number(stored)
    if (
        [
            ButtonStyle.Primary,
            ButtonStyle.Secondary,
            ButtonStyle.Success,
            ButtonStyle.Danger,
        ].includes(n)
    )
        return n
    return STYLE_MAP[String(stored ?? '').toLowerCase()] ?? ButtonStyle.Primary
}

/** Can the bot post in this channel? */
function botCanPost(channel, guild) {
    const me = guild.members.me
    return Boolean(
        channel?.isTextBased?.() &&
        me &&
        channel
            .permissionsFor(me)
            ?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
            ])
    )
}

/** Why a role can't be put on a panel by this member (null = fine). Pure for tests. */
function roleProblem(
    role,
    { guildId, botTopPosition, memberTopPosition, isOwner }
) {
    if (role.id === guildId)
        return 'You cannot use **@everyone** on a role panel.'
    if (role.managed)
        return `**${role.name}** is managed by an integration and can't be assigned.`
    if (role.position >= botTopPosition) {
        return `I can't assign **${role.name}** — my highest role must be above it.`
    }
    // Otherwise a Manage Roles member could hand themselves a role above their own.
    if (!isOwner && role.position >= memberTopPosition) {
        return `You can't add **${role.name}** — it's at or above your highest role.`
    }
    return null
}

const STYLE_MAP = {
    primary: ButtonStyle.Primary,
    secondary: ButtonStyle.Secondary,
    success: ButtonStyle.Success,
    danger: ButtonStyle.Danger,
}

/**
 * Panels created by the old wizard stored panelData as
 * { type, content } with content being a string OR an object. Normalize any
 * legacy shape into { title, description, footer, imageUri, color }.
 */
function normalizePanelData(panel) {
    const pd = panel.panelData ?? {}
    const legacy =
        typeof pd.content === 'object' && pd.content !== null ? pd.content : {}
    const legacyText = typeof pd.content === 'string' ? pd.content : null

    return {
        title: pd.title ?? legacy.title ?? null,
        description: pd.description ?? legacy.description ?? legacyText ?? null,
        footer: pd.footer ?? legacy.footer ?? null,
        imageUri: pd.imageUri ?? legacy.imageUri ?? null,
        color: pd.color ?? null,
    }
}

/** Build the panel buttons as rows of at most MAX_PER_ROW, emoji included. */
function buildButtonRows(buttons) {
    const rows = []
    let currentRow = new ActionRowBuilder()

    for (const button of buttons) {
        const builder = new ButtonBuilder()
            .setCustomId(button.customId)
            .setLabel(button.label)
            .setStyle(resolveStyle(button.style))

        if (button.emoji) {
            try {
                builder.setEmoji(button.emoji)
            } catch {
                // Invalid emoji — render without it instead of failing the panel.
            }
        }

        currentRow.addComponents(builder)
        if (currentRow.components.length === MAX_PER_ROW) {
            rows.push(currentRow)
            currentRow = new ActionRowBuilder()
        }
    }

    if (currentRow.components.length > 0) {
        rows.push(currentRow)
    }
    return rows
}

/** Render + send a stored panel to its configured channel. */
async function sendPanel(interaction, panel) {
    const channel = interaction.guild.channels.cache.get(panel.channelId)
    if (!channel?.isTextBased?.()) {
        return replyError(
            interaction,
            `The channel saved for panel **${panel.panelName}** no longer exists. Recreate the panel with \`/buttonrole create\`.`
        )
    }

    const { title, description, footer, imageUri, color } =
        normalizePanelData(panel)
    if (!description && !title) {
        return replyError(
            interaction,
            `Panel **${panel.panelName}** has no message content. Add a description with \`/buttonrole create\` and recreate it.`
        )
    }

    if (!botCanPost(channel, interaction.guild)) {
        return replyError(
            interaction,
            `I can't post in ${channel}. Give me **View Channel** and **Send Messages** there.`
        )
    }

    const rows = buildButtonRows(panel.buttons ?? [])

    const { containers, flags } = buildContainer({
        color: color ?? 'info',
        title: title ?? undefined,
        description: description ?? ' ',
        footerText: footer ?? undefined,
        imageUrl: imageUri ?? undefined,
    })

    for (const row of rows) {
        containers[0].addActionRowComponents(row)
    }

    // V2 text pings — a panel mentioning roles must not ping them.
    await channel.send({
        components: containers,
        flags,
        allowedMentions: { parse: [] },
    })
    return replySuccess(
        interaction,
        `Panel **${panel.panelName}** sent to ${channel}.`
    )
}

// ---------------------------------------------------------------- command

// Pure helpers are re-exported at the bottom for reuse and testing.

module.exports = {
    data: new SlashCommandBuilder()
        .setName('buttonrole')
        .setDescription('Manage self-assignable button role panels')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
        .setDMPermission(false)
        .addSubcommand((subcommand) =>
            subcommand
                .setName('create')
                .setDescription('Create a new button role panel')
                .addStringOption((option) =>
                    option
                        .setName('panel_name')
                        .setDescription('Unique name for the panel')
                        .setRequired(true)
                        .setMaxLength(50)
                )
                .addChannelOption((option) =>
                    option
                        .setName('channel')
                        .setDescription('Channel the panel will be sent to')
                        .setRequired(true)
                        .addChannelTypes(
                            ChannelType.GuildText,
                            ChannelType.GuildAnnouncement
                        )
                )
                .addStringOption((option) =>
                    option
                        .setName('description')
                        .setDescription(
                            'Panel message text (supports markdown)'
                        )
                        .setRequired(true)
                        .setMaxLength(3000)
                )
                .addStringOption((option) =>
                    option
                        .setName('title')
                        .setDescription('Panel title')
                        .setRequired(false)
                        .setMaxLength(200)
                )
                .addStringOption((option) =>
                    option
                        .setName('footer')
                        .setDescription('Panel footer text')
                        .setRequired(false)
                        .setMaxLength(200)
                )
                .addStringOption((option) =>
                    option
                        .setName('image_url')
                        .setDescription('Image URL shown on the panel')
                        .setRequired(false)
                        .setMaxLength(500)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('addbutton')
                .setDescription('Add a role button to an existing panel')
                .addStringOption((option) =>
                    option
                        .setName('panel_name')
                        .setDescription('The panel to add the button to')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('label')
                        .setDescription('Button label')
                        .setRequired(true)
                        .setMaxLength(80)
                )
                .addRoleOption((option) =>
                    option
                        .setName('role')
                        .setDescription('Role the button gives/removes')
                        .setRequired(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('emoji')
                        .setDescription('Emoji shown on the button (optional)')
                        .setRequired(false)
                        .setMaxLength(64)
                )
                .addStringOption((option) =>
                    option
                        .setName('style')
                        .setDescription('Button colour')
                        .setRequired(false)
                        .addChoices(...STYLE_CHOICES)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('send')
                .setDescription('Send a saved panel to its channel')
                .addStringOption((option) =>
                    option
                        .setName('panel_name')
                        .setDescription('The panel to send')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('list')
                .setDescription("List this server's button role panels")
        )
        .addSubcommand((subcommand) =>
            subcommand
                .setName('remove')
                .setDescription('Delete a panel')
                .addStringOption((option) =>
                    option
                        .setName('panel_name')
                        .setDescription('The panel to delete')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
        ),

    async autocomplete(interaction) {
        const focused = interaction.options.getFocused().trim().toLowerCase()
        const panels = await ButtonRole.find(
            { guildId: interaction.guildId },
            'panelName'
        ).lean()
        const names = panels
            .map((p) => p.panelName)
            .filter((name) => name.toLowerCase().includes(focused))
        await respondSafe(
            interaction,
            safeChoices(names.map((name) => ({ name, value: name })))
        )
    },

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return replyError(
                interaction,
                'Button role panels only work inside a server.'
            )
        }
        if (
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageRoles)
        ) {
            return replyError(
                interaction,
                'You need the `Manage Roles` permission to manage button role panels.'
            )
        }

        const subcommand = interaction.options.getSubcommand()

        try {
            switch (subcommand) {
                case 'create':
                    return await handleCreate(interaction)
                case 'addbutton':
                    return await handleAddButton(interaction)
                case 'send':
                    return await handleSend(interaction)
                case 'list':
                    return await handleList(interaction)
                case 'remove':
                    return await handleRemove(interaction)
            }
        } catch (error) {
            console.error(`[buttonrole:${subcommand}] failed:`, error)
            return replyError(
                interaction,
                'Something went wrong while managing button role panels. Please try again.'
            )
        }
    },
}

// ---------------------------------------------------------------- handlers

async function handleCreate(interaction) {
    const panelName = interaction.options.getString('panel_name')
    const channel = interaction.options.getChannel('channel')
    const description = interaction.options.getString('description')
    const title = interaction.options.getString('title')
    const footer = interaction.options.getString('footer')
    const imageUrl = interaction.options.getString('image_url')

    if (imageUrl && !/^https?:\/\//i.test(imageUrl)) {
        return replyError(
            interaction,
            'The image URL must start with `http://` or `https://`.'
        )
    }
    if (!botCanPost(channel, interaction.guild)) {
        return replyError(
            interaction,
            `I can't post in ${channel}. Give me **View Channel** and **Send Messages** there first.`
        )
    }

    try {
        await ButtonRole.create({
            guildId: interaction.guild.id,
            panelName,
            panelData: {
                title,
                description,
                footer,
                imageUri: imageUrl,
            },
            buttons: [],
            channelId: channel.id,
        })
    } catch (error) {
        // Unique (guildId, panelName) index — also covers two creates racing.
        if (error?.code !== 11000) throw error
        return replyError(
            interaction,
            `A panel named **${panelName}** already exists. Pick another name, or remove it first with \`/buttonrole remove\`.`
        )
    }

    return replySuccess(
        interaction,
        `Panel **${panelName}** created. Add buttons to it with \`/buttonrole addbutton\`, then send it with \`/buttonrole send\`.`
    )
}

async function handleAddButton(interaction) {
    const panelName = interaction.options.getString('panel_name')
    const label = interaction.options.getString('label')
    const role = interaction.options.getRole('role')
    const emoji = interaction.options.getString('emoji')
    const styleName = interaction.options.getString('style') ?? 'primary'
    const style = STYLE_MAP[styleName] ?? ButtonStyle.Primary

    const { guild } = interaction
    const problem = roleProblem(role, {
        guildId: guild.id,
        botTopPosition: guild.members.me?.roles.highest.position ?? 0,
        memberTopPosition: interaction.member.roles?.highest?.position ?? 0,
        isOwner: guild.ownerId === interaction.user.id,
    })
    if (problem) return replyError(interaction, problem)

    const customId = `br-${guild.id}-${Date.now()}-${Math.floor(Math.random() * 1000)}`
    // Atomic push guarded by the size cap (no read-modify-save race).
    const panel = await ButtonRole.findOneAndUpdate(
        {
            guildId: guild.id,
            panelName,
            [`buttons.${MAX_BUTTONS - 1}`]: { $exists: false },
        },
        {
            $push: {
                buttons: {
                    label,
                    roleId: role.id,
                    style,
                    customId,
                    emoji: emoji ?? undefined,
                },
            },
        },
        { new: true }
    )
    if (!panel) {
        const exists = await ButtonRole.exists({ guildId: guild.id, panelName })
        return replyError(
            interaction,
            exists
                ? `Panel **${panelName}** already has the maximum of ${MAX_BUTTONS} buttons.`
                : `No panel named **${panelName}** exists in this server. Create it first with \`/buttonrole create\`.`
        )
    }

    return replySuccess(
        interaction,
        `Button **${label}** → ${role} added to **${panelName}** (${panel.buttons.length}/${MAX_BUTTONS}). Publish it with \`/buttonrole send\`.`
    )
}

async function handleSend(interaction) {
    const panelName = interaction.options.getString('panel_name')
    const panel = await ButtonRole.findOne({
        guildId: interaction.guild.id,
        panelName,
    })
    if (!panel) {
        return replyError(
            interaction,
            `No panel named **${panelName}** exists in this server.`
        )
    }
    if (!panel.buttons?.length) {
        return replyError(
            interaction,
            `Panel **${panelName}** has no buttons yet. Add some with \`/buttonrole addbutton\` first.`
        )
    }
    return sendPanel(interaction, panel)
}

async function handleList(interaction) {
    const panels = await ButtonRole.find({
        guildId: interaction.guild.id,
    })
        .sort({ createdAt: 1 })
        .lean()

    if (!panels.length) {
        return replyError(
            interaction,
            'No button role panels in this server yet. Create one with `/buttonrole create`.'
        )
    }

    return replyAction(interaction, {
        color: 'info',
        title: '🎛️ Button Role Panels',
        description: panels
            .map(
                (panel) =>
                    `> **${panel.panelName}** — ${panel.buttons?.length ?? 0} button(s) → <#${panel.channelId}>`
            )
            .join('\n'),
    })
}

async function handleRemove(interaction) {
    const panelName = interaction.options.getString('panel_name')
    const deleted = await ButtonRole.findOneAndDelete({
        guildId: interaction.guild.id,
        panelName,
    })

    if (!deleted) {
        return replyError(
            interaction,
            `No panel named **${panelName}** exists in this server.`
        )
    }

    return replySuccess(
        interaction,
        `Panel **${panelName}** deleted. Existing messages stay online, but their buttons no longer toggle roles.`
    )
}

// Pure helpers exported for reuse (panel rendering) and for tests.
module.exports.buildButtonRows = buildButtonRows
module.exports.normalizePanelData = normalizePanelData
module.exports.resolveStyle = resolveStyle
module.exports.roleProblem = roleProblem
