const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const fs = require('fs')
const path = require('path')
const {
    replySuccess,
    replyError,
    editReplyAction,
} = require('../../utils/embeds')

/**
 * Bot owner check that also works for team-owned applications (owner is a
 * Team there, so comparing owner.id with the user id never matched).
 */
async function isBotOwner(interaction) {
    const application = interaction.client.application
    const owner =
        application?.owner ??
        (await application?.fetch().catch(() => null))?.owner
    if (!owner) return false
    if (owner.members) return owner.members.has(interaction.user.id) // Team
    return owner.id === interaction.user.id
}

module.exports = {
    ownerOnly: true,

    data: new SlashCommandBuilder()
        .setName('reload')
        .setDescription(
            'Hot-reload command files without restarting the bot. (Owner only)'
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addStringOption((option) =>
            option
                .setName('command')
                .setDescription(
                    'Specific command name to reload (omit to reload all).'
                )
                .setRequired(false)
        ),

    async execute(interaction) {
        const { client } = interaction

        // --- 1. Owner check ---
        if (!(await isBotOwner(interaction))) {
            return replyError(
                interaction,
                'Only the bot owner can reload commands.'
            )
        }

        const commandsDir = path.join(__dirname, '../../commands')
        const allFiles = this.walkCommands(commandsDir)
        const targetName = interaction.options.getString('command')

        // --- 2. Specific-command reload (fast path, no defer needed) ---
        if (targetName) {
            const match = allFiles.find((file) => {
                try {
                    const cached = require.cache[require.resolve(file)]
                    return cached?.exports?.data?.name === targetName
                } catch {
                    return false
                }
            })

            if (!match) {
                return replyError(
                    interaction,
                    `No reloadable command named \`${targetName}\` was found.`
                )
            }

            const category =
                path.relative(commandsDir, match).split(path.sep)[0] ||
                'Uncategorized'

            try {
                const resolved = require.resolve(match)
                delete require.cache[resolved]
                const command = require(match)
                if (!command?.data?.name) {
                    console.error(
                        `reload: ${match} does not export a valid command`
                    )
                    return replyError(
                        interaction,
                        `\`${match}\` does not export a valid command.`
                    )
                }
                client.commands.set(command.data.name, {
                    ...command,
                    category,
                })
                return replySuccess(
                    interaction,
                    `Reloaded \`${command.data.name}\` (\`${category}\`) successfully. Music and WorldWar continue running uninterrupted.`
                )
            } catch (err) {
                console.error(`reload: failed to load ${match}: ${err.message}`)
                return replyError(
                    interaction,
                    `Failed to reload \`${targetName}\`: \`${err.message}\``
                )
            }
        }

        // --- 3. Full reload — defer first (walks all files) ---
        await interaction.deferReply({ ephemeral: true })

        let reloaded = 0
        let failed = 0
        const categories = new Set()

        for (const file of allFiles) {
            const category =
                path.relative(commandsDir, file).split(path.sep)[0] ||
                'Uncategorized'

            try {
                const resolved = require.resolve(file)
                delete require.cache[resolved]
                const command = require(file)

                if (!command?.data?.name) {
                    console.error(
                        `reload: skipping ${file} (no command.data.name)`
                    )
                    failed++
                    continue
                }

                client.commands.set(command.data.name, {
                    ...command,
                    category,
                })
                categories.add(category)
                reloaded++
            } catch (err) {
                // Skip files that fail to load; the existing Map entry (if any)
                // stays intact so the bot keeps running the old working version.
                console.error(`reload: failed to load ${file}: ${err.message}`)
                failed++
            }
        }

        if (reloaded === 0) {
            return editReplyAction(interaction, {
                color: 'error',
                description: 'No commands were reloaded.',
            })
        }

        const summary = `Reloaded ${reloaded} command${
            reloaded === 1 ? '' : 's'
        } across ${categories.size} categor${
            categories.size === 1 ? 'y' : 'ies'
        }${failed ? `, ${failed} failed` : ''}.`

        return editReplyAction(interaction, {
            color: failed > 0 ? 'warn' : 'success',
            description: summary,
        })
    },

    // --- Recursively walk a directory and return all .js file paths ---
    walkCommands(dir) {
        const results = []
        let entries = []
        try {
            entries = fs.readdirSync(dir, { withFileTypes: true })
        } catch (err) {
            console.error(`reload: cannot read ${dir}: ${err.message}`)
            return results
        }
        for (const entry of entries) {
            const full = path.join(dir, entry.name)
            if (entry.isDirectory()) {
                results.push(...this.walkCommands(full))
            } else if (entry.isFile() && entry.name.endsWith('.js')) {
                results.push(full)
            }
        }
        return results
    },
}
