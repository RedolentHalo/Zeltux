const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyAction, replyError } = require('../../utils/embeds')
const { respondSafe } = require('../../utils/autocomplete')
const {
    MODULES,
    LOCKED_MODULE_KEYS,
    LOCKED_COMMAND_NAMES,
    moduleFromFolder,
    moduleFromKey,
    getGuildBlocks,
    setModuleDisabled,
    setCommandDisabled,
} = require('../../utils/commandAccess')

// /modules — per-guild enable/disable of whole modules (command folders)
// and individual commands. Guild-only, ManageGuild.
//
// Guard rails:
//   - the Admin module itself cannot be disabled (it contains /modules —
//     disabling it would lock every manager out of ever re-enabling);
//   - /modules cannot be disabled as a single command either;
//   - owner-only commands (/restart, /reload) are never touched — guild
//     toggles never apply to them (see utils/commandAccess.checkAccess).

module.exports = {
    data: new SlashCommandBuilder()
        .setName('modules')
        .setDescription('Enable or disable command modules in this server')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addSubcommand((sub) =>
            sub
                .setName('list')
                .setDescription('Show every module and its state')
        )
        .addSubcommand((sub) =>
            sub
                .setName('module')
                .setDescription('Enable or disable an entire module')
                .addStringOption((option) =>
                    option
                        .setName('name')
                        .setDescription('Module to toggle')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('state')
                        .setDescription('Enable or disable')
                        .setRequired(true)
                        .addChoices(
                            { name: 'Enabled', value: 'on' },
                            { name: 'Disabled', value: 'off' }
                        )
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('command')
                .setDescription('Enable or disable a single command')
                .addStringOption((option) =>
                    option
                        .setName('name')
                        .setDescription('Command to toggle')
                        .setRequired(true)
                        .setAutocomplete(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('state')
                        .setDescription('Enable or disable')
                        .setRequired(true)
                        .addChoices(
                            { name: 'Enabled', value: 'on' },
                            { name: 'Disabled', value: 'off' }
                        )
                )
        )
        .setDMPermission(false),

    async autocomplete(interaction) {
        const sub = interaction.options.getSubcommand()
        const focused = interaction.options.getFocused().trim().toLowerCase()
        if (sub === 'module') {
            const choices = MODULES.map((m) => ({
                name: `${m.emoji} ${m.label}`,
                value: m.key,
            })).filter((c) => c.name.toLowerCase().includes(focused))
            return respondSafe(interaction, choices.slice(0, 25))
        }
        if (sub === 'command') {
            const commands = [...interaction.client.commands.values()]
                .filter(
                    (c) =>
                        !c.ownerOnly &&
                        !LOCKED_COMMAND_NAMES.includes(c.data?.name)
                )
                .map((c) => ({
                    name: `/${c.data.name}`,
                    value: c.data.name,
                }))
                .filter((c) => c.name.toLowerCase().includes(focused))
            return respondSafe(interaction, commands.slice(0, 25))
        }
        return respondSafe(interaction, [])
    },

    async execute(interaction) {
        if (!interaction.inGuild()) {
            return replyError(
                interaction,
                'Module settings only exist per server — run this in a server.'
            )
        }
        if (
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return replyError(
                interaction,
                'You need the `Manage Server` permission to toggle modules.'
            )
        }

        const sub = interaction.options.getSubcommand()
        const guildId = interaction.guildId

        // ---- list ----
        if (sub === 'list') {
            const { disabledModules, disabledCommands } =
                await getGuildBlocks(guildId)
            const counts = {}
            for (const command of interaction.client.commands.values()) {
                if (command.ownerOnly) continue
                const mod = moduleFromFolder(command.category)
                if (mod) counts[mod.key] = (counts[mod.key] ?? 0) + 1
            }
            const lines = MODULES.map((m) => {
                const locked = LOCKED_MODULE_KEYS.includes(m.key)
                const disabled = disabledModules.includes(m.key)
                const state = locked
                    ? '🔒 always on'
                    : disabled
                      ? '🔴 disabled'
                      : '🟢 enabled'
                return `-# ${m.emoji} **${m.label}** — ${counts[m.key] ?? 0} command${(counts[m.key] ?? 0) === 1 ? '' : 's'} • ${state}`
            })
            const disabledCommandsLine = disabledCommands.length
                ? `\n\n**Disabled commands**\n${disabledCommands
                      .map((name) => `-# \`/${name}\``)
                      .join('\n')}`
                : ''
            return replyAction(interaction, {
                color: 'info',
                title: '🧩 Modules in this server',
                description: lines.join('\n') + disabledCommandsLine,
                user: interaction.user,
                client: interaction.client,
            })
        }

        const state = interaction.options.getString('state')
        const disable = state === 'off'

        // ---- module toggle ----
        if (sub === 'module') {
            const nameInput = interaction.options.getString('name')
            const mod = moduleFromKey(nameInput)
            if (!mod) {
                return replyError(
                    interaction,
                    `Unknown module \`${nameInput}\`. Use \`/modules list\` to see the keys.`
                )
            }
            if (LOCKED_MODULE_KEYS.includes(mod.key)) {
                return replyError(
                    interaction,
                    `The **${mod.label}** module cannot be disabled — it contains \`/modules\` itself, and turning it off would lock every manager out.`
                )
            }
            const result = await setModuleDisabled(guildId, mod.key, disable)
            const others = result.list.filter((k) => k !== mod.key)
            return replyAction(interaction, {
                color: disable ? 'error' : 'success',
                title: disable ? 'Module disabled' : 'Module enabled',
                description:
                    `The **${mod.label}** module is now **${disable ? 'disabled' : 'enabled'}**.` +
                    (disable && others.length
                        ? `\nAlso currently disabled: ${others.map((k) => moduleFromKey(k)?.label ?? k).join(', ')}`
                        : ''),
                user: interaction.user,
                client: interaction.client,
            })
        }

        // ---- command toggle ----
        const nameInput = interaction.options.getString('name')
        const command = interaction.client.commands.get(nameInput)
        if (!command || command.ownerOnly) {
            return replyError(
                interaction,
                `Unknown or owner-only command \`${nameInput}\`.`
            )
        }
        if (LOCKED_COMMAND_NAMES.includes(command.data.name)) {
            return replyError(
                interaction,
                `\`/${command.data.name}\` cannot be disabled — it is what re-enables commands.`
            )
        }
        const result = await setCommandDisabled(
            guildId,
            command.data.name,
            disable
        )
        return replyAction(interaction, {
            color: disable ? 'error' : 'success',
            title: disable ? 'Command disabled' : 'Command enabled',
            description: `\`/${command.data.name}\` is now **${disable ? 'disabled' : 'enabled'}** in this server.`,
            user: interaction.user,
            client: interaction.client,
        })
    },
}
