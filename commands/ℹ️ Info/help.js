const {
    SlashCommandBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    PermissionsBitField,
} = require('discord.js')
const Fuse = require('fuse.js')
const {
    replyAction,
    replyError,
    buildContainer,
} = require('../../utils/embeds')
const { getGuildBlocks, guildBlockFor } = require('../../utils/commandAccess')

// /help — compact redesign.
//
// The old panel showed every category twice (once as 9 blockquoted fields
// plus again inside the select menu) and paginated 6 commands at a time with
// prev/next buttons, which made it feel chunky. This version:
//   - home view: one small-text line per category (emoji + name + count)
//   - category view: every command listed at once as "/name — description"
//   - a single select menu drives everything (Home is its first option),
//     no pagination buttons
//   - owner-only commands (restart / reload) stay hidden
//
// Layout note: a select menu occupies the FULL width of its action row
// (5/5) and must be the only component in that row. Putting the 🏠 Home
// button next to the menu was rejected by Discord with
// DiscordAPIError[50035] COMPONENT_LAYOUT_WIDTH_EXCEEDED — so "Home" is a
// menu option instead, and the menu's action row lives inside the container
// (the same proven pattern as the ticket panels and the calculator).

const isOwnerCommand = (command) => command?.ownerOnly === true

// In a server, hide commands whose default permission the viewer lacks —
// they can't see or run them anyway, so listing them is just noise.
const canSee = (interaction, command) => {
    const raw = command?.data?.default_member_permissions
    if (!raw || !interaction.inGuild() || !interaction.memberPermissions)
        return true
    return interaction.memberPermissions.has(
        new PermissionsBitField(BigInt(raw))
    )
}

// Interaction errors that are safe to ignore: the token is gone
// (Unknown interaction / already acknowledged) or the message was deleted.
const isStaleInteractionError = (error) =>
    [10062, 10008, 40060].includes(error?.code) ||
    [
        'Unknown interaction',
        'Unknown Message',
        'already been acknowledged',
    ].some((fragment) => error?.message?.includes(fragment))

const HOME_VALUE = '__home'

// A TextDisplay's content is capped at 4096 characters — never send a body
// close to that; the biggest category today is ~900.
const MAX_BODY = 4000

const categoryMap = {
    '⚙️ Admin': { name: 'Administration', emoji: '⚙️' },
    '🎈 Fun': { name: 'Fun & Games', emoji: '🎉' },
    '🎫 Tickets': { name: 'Tickets', emoji: '🎫' },
    '🎮 General': { name: 'General', emoji: '🎮' },
    '🎵 Music': { name: 'Music', emoji: '🎵' },
    '🔨 Moderation': { name: 'Moderation', emoji: '🔨' },
    '🪛 Utility': { name: 'Utility', emoji: '🪛' },
    '🟩 Minecraft': { name: 'Minecraft', emoji: '🟩' },
    'ℹ️ Info': { name: 'Information', emoji: 'ℹ️' },
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('help')
        .setDescription('Displays a compact list of commands.')
        .addStringOption((option) =>
            option
                .setName('command')
                .setDescription('Get detailed info about a specific command')
                .setAutocomplete(true)
        )
        .addStringOption((option) =>
            option
                .setName('search')
                .setDescription('Search for commands using keywords')
        ),

    async autocomplete(interaction) {
        const focusedValue = interaction.options.getFocused().trim()

        const visibleCommands = [
            ...interaction.client.commands.values(),
        ].filter(
            (command) =>
                !isOwnerCommand(command) && canSee(interaction, command)
        )

        const filtered = visibleCommands
            .map((command) => command.data.name)
            .filter((name) => name.includes(focusedValue.toLowerCase()))
            .sort((a, b) => a.indexOf(focusedValue) - b.indexOf(focusedValue))
            .slice(0, 25)
            .map((name) => ({ name, value: name }))

        await interaction.respond(filtered).catch(() => {})
    },

    async execute(interaction) {
        const { client } = interaction
        const commandName = interaction.options.getString('command')
        const searchQuery = interaction.options.getString('search')

        let visibleCommands = [...client.commands.values()].filter(
            (command) =>
                !isOwnerCommand(command) && canSee(interaction, command)
        )

        // In a guild, commands disabled via /modules are hidden from the
        // browser entirely (they only reply "disabled" if invoked anyway).
        // Bot-wide user restrictions are NOT applied here — that is the
        // owner's business, not this server's.
        let blocks = null
        let hiddenCount = 0
        if (interaction.guildId) {
            blocks = await getGuildBlocks(interaction.guildId).catch(() => null)
            if (blocks) {
                const before = visibleCommands.length
                visibleCommands = visibleCommands.filter(
                    (command) => !guildBlockFor(blocks, command)
                )
                hiddenCount = before - visibleCommands.length
            }
        }

        // ---- Fuzzy search ----
        if (searchQuery) {
            const fuse = new Fuse(visibleCommands, {
                keys: ['data.name', 'data.description'],
                threshold: 0.4,
            })
            const results = fuse.search(searchQuery)
            if (!results.length) {
                return replyError(
                    interaction,
                    `No commands found matching "${searchQuery}".`
                )
            }
            return replyAction(interaction, {
                color: 'info',
                title: `🔎 Search: "${searchQuery}"`,
                description: results
                    .slice(0, 15)
                    .map(
                        (r) =>
                            `\`/${r.item.data.name}\` — ${r.item.data.description || 'No description.'}`
                    )
                    .join('\n'),
                ephemeral: false,
            })
        }

        // ---- Single command detail ----
        if (commandName) {
            const command = client.commands.get(commandName)
            if (!command || isOwnerCommand(command)) {
                return replyError(interaction, 'Command not found!')
            }
            const detailBlock = interaction.guildId
                ? guildBlockFor(blocks, command)
                : null
            if (detailBlock) {
                return replyError(
                    interaction,
                    detailBlock.scope === 'module'
                        ? `/${command.data.name} is part of the **${detailBlock.label}** module, which is disabled in this server.`
                        : `/${command.data.name} is disabled in this server.`
                )
            }
            return replyAction(interaction, {
                color: 'info',
                title: `🔍 /${command.data.name}`,
                description:
                    command.data.description || 'No description available.',
                fields: [
                    {
                        name: 'Usage',
                        value:
                            `\`/${command.data.name}\`` +
                            (command.data.options?.length
                                ? ' ' +
                                  command.data.options
                                      .map((opt) => `<${opt.name}>`)
                                      .join(' ')
                                : ''),
                    },
                    ...(command.data.options?.length
                        ? [
                              {
                                  name: 'Options',
                                  value: command.data.options
                                      .map(
                                          (opt) =>
                                              `• \`${opt.name}\` — ${opt.description || 'No description.'}`
                                      )
                                      .join('\n'),
                              },
                          ]
                        : []),
                ],
                ephemeral: false,
            })
        }

        // ---- Category browser ----
        const categories = {}
        visibleCommands.forEach((cmd) => {
            const rawCategory = cmd.category || 'Uncategorized'
            const display = categoryMap[rawCategory] || {
                name: rawCategory,
                emoji: '📁',
            }
            const key = `${display.emoji} ${display.name}`
            if (!categories[key]) categories[key] = []
            categories[key].push(cmd.data.name)
        })

        const total = Object.values(categories).reduce(
            (n, list) => n + list.length,
            0
        )

        // The menu must sit alone in its action row. The currently shown
        // view's option is preselected; "Home" is the first option, so one
        // menu covers all navigation.
        const buildMenu = (current, { disabled = false } = {}) => {
            const menu = new StringSelectMenuBuilder()
                .setCustomId(`help-menu:${interaction.id}`)
                .setPlaceholder(
                    disabled
                        ? 'Session ended — run /help again'
                        : 'Browse a category'
                )
                .addOptions(
                    {
                        label: 'Home',
                        value: HOME_VALUE,
                        emoji: '🏠',
                        description: 'Back to the overview',
                    },
                    ...Object.entries(categories)
                        .slice(0, 24) // 25 options max (Home + 24 categories)
                        .map(([category, commands]) => ({
                            label: category,
                            value: category,
                            description: `${commands.length} command${commands.length === 1 ? '' : 's'}`,
                            default: category === current,
                        }))
                )
            return disabled ? menu.setDisabled(true) : menu
        }

        const render = (current, { disabled = false } = {}) => {
            let opts
            if (current && categories[current]) {
                const lines = categories[current].map((name) => {
                    const cmd = client.commands.get(name)
                    return `\`/${name}\` — ${cmd?.data?.description || 'No description.'}`
                })
                let body = lines.join('\n')
                if (body.length > MAX_BODY)
                    body = body.slice(0, MAX_BODY - 1) + '…'
                opts = {
                    color: 'info',
                    title: current,
                    description: body,
                    user: interaction.user,
                    client,
                }
            } else {
                opts = {
                    color: 'info',
                    title: '✨ Zeltux Help',
                    description: [
                        `Pick a category below — ${total} command${total === 1 ? '' : 's'} you can use. \`/help command:<name>\` shows details for one command.`,
                        '🚀 New here? **`/guide`** walks you through setting everything up.',
                        ...Object.entries(categories).map(
                            ([name, commands]) =>
                                `-# ${name} — ${commands.length}`
                        ),
                        ...(hiddenCount
                            ? [
                                  `-# ${hiddenCount} command${hiddenCount === 1 ? '' : 's'} hidden — disabled in this server (\`/modules\`)`,
                              ]
                            : []),
                    ].join('\n'),
                    user: interaction.user,
                    client,
                }
            }

            const { containers, flags } = buildContainer(opts)
            const menuRow = new ActionRowBuilder().addComponents(
                buildMenu(current, { disabled })
            )
            containers[0].addActionRowComponents(menuRow)
            return { components: containers, flags }
        }

        const home = render(null)
        const response = await interaction.reply({
            components: home.components,
            flags: home.flags,
            withResponse: true,
        })
        const message = response.resource?.message
        if (!message) return // nowhere to listen for menu clicks

        // Listen on THIS reply only (a channel-wide collector with a shared
        // customId made two /help panels in one channel react to each other),
        // and only to the person who ran it.
        const filter = (i) =>
            i.customId === `help-menu:${interaction.id}` &&
            i.user.id === interaction.user.id
        const collector = message.createMessageComponentCollector({
            filter,
            time: 300000,
        })

        let current = null

        collector.on('collect', async (i) => {
            try {
                current = i.values[0] === HOME_VALUE ? null : i.values[0]
                await interaction.editReply(render(current))
                if (!i.replied && !i.deferred) await i.deferUpdate()
            } catch (error) {
                // A late click after the token expired must not become an
                // unhandled rejection (DiscordAPIError 10062 Unknown
                // interaction), and a deleted message is cosmetic only.
                if (!isStaleInteractionError(error)) {
                    console.error('[help] collector error:', error)
                }
            }
        })

        collector.on('end', async () => {
            // Session over: disable the menu (keeping the last view visible)
            // so it is clear this browser is no longer interactive. Ignore
            // failures — they are cosmetic only.
            try {
                await interaction.editReply(render(current, { disabled: true }))
            } catch (error) {
                if (!isStaleInteractionError(error)) {
                    console.error(
                        '[help] end-of-session cleanup failed:',
                        error?.message ?? error
                    )
                }
            }
        })
    },
}
