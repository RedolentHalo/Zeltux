const { Events } = require('discord.js')
const { dispatchInteraction } = require('../../utils/interactionRouter')
const {
    checkAccess,
    denyReply,
    autocompleteAllowed,
} = require('../../utils/commandAccess')

module.exports = {
    name: Events.InteractionCreate,

    async execute(interaction) {
        // ---- Slash commands ----
        if (interaction.isChatInputCommand()) {
            const command = interaction.client.commands.get(
                interaction.commandName
            )
            if (!command) {
                console.error(
                    `No command matching ${interaction.commandName} was found.`
                )
                return
            }

            // Access gate: bot-wide user restrictions (everywhere, DMs
            // included) and per-guild module/command disables. Owner-only
            // commands are exempt from guild toggles but never from user
            // restrictions that target them by name ('*' still skips them
            // only for /restrict itself).
            const access = await checkAccess(interaction, command).catch(
                () => ({ allowed: true })
            )
            if (!access.allowed) {
                await denyReply(interaction, access.message)
                return
            }

            // Commands may declare `botPermissions`: check them up front in this
            // channel so users get a clear message instead of a half-run command.
            if (
                command.botPermissions?.length &&
                interaction.inGuild() &&
                interaction.appPermissions
            ) {
                const missing = interaction.appPermissions.missing(
                    command.botPermissions
                )
                if (missing.length) {
                    const pretty = missing
                        .map(
                            (p) =>
                                `**${p.replace(/([a-z])([A-Z])/g, '$1 $2')}**`
                        )
                        .join(', ')
                    await denyReply(
                        interaction,
                        `I'm missing ${pretty} in this channel. Ask an admin to grant it, then try again.`
                    )
                    return
                }
            }

            try {
                await command.execute(interaction)
            } catch (error) {
                console.error(`[command:${interaction.commandName}]`, error)

                // Best-effort user feedback. The fallback reply deliberately
                // uses plain legacy content: it must work no matter what
                // reply state the command died in.
                try {
                    const message =
                        'Something went wrong while running that command. Please try again — if it keeps failing, contact the bot owner.'
                    if (interaction.replied || interaction.deferred) {
                        await interaction.followUp({
                            content: message,
                            ephemeral: true,
                        })
                    } else {
                        await interaction.reply({
                            content: message,
                            ephemeral: true,
                        })
                    }
                } catch (replyError) {
                    // Interaction token already consumed/expired — nothing to do.
                    if (![10062, 40060].includes(replyError?.code)) {
                        console.error(
                            '[interactionCreate] fallback reply failed:',
                            replyError?.message
                        )
                    }
                }
            }
            return
        }

        // ---- Autocomplete ----
        if (interaction.isAutocomplete()) {
            const command = interaction.client.commands.get(
                interaction.commandName
            )
            if (command?.autocomplete) {
                // Mirror the command gate: restricted/disabled commands
                // stop suggesting themselves.
                const allowed = await autocompleteAllowed(
                    interaction,
                    command
                ).catch(() => true)
                if (!allowed) {
                    await interaction.respond([]).catch(() => {})
                    return
                }
                try {
                    await command.autocomplete(interaction)
                } catch (error) {
                    console.error('Autocomplete error:', error)
                    await interaction.respond([]).catch(() => {})
                }
            }
            return
        }

        // ---- Buttons / select menus / modals -> feature handlers ----
        // Everything else (tickets, giveaways, button roles, WorldWar,
        // verify/voice/trap, embed-builder modal) is routed through a single
        // ordered pipeline instead of seven separate listeners.
        await dispatchInteraction(interaction)
    },
}
