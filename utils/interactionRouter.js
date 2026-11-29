// utils/interactionRouter.js
// Single dispatch pipeline for non-command interactions (buttons, select
// menus, user selects, modals).
//
// WHY: interaction handling used to be spread across seven separate
// InteractionCreate listeners (commands, giveaways, tickets, button roles,
// WorldWar, embed-builder modal, verify/voice/trap) — the classic "several
// bots glued together" problem. Every listener fired on EVERY interaction,
// duplicate customIds could be answered twice, and one buggy handler could
// break the others. Now events/client/interactionCreate.js is the only
// InteractionCreate listener; it dispatches component/modal interactions here.
//
// Each handler module in interactions/ receives the interaction and returns:
//   true  -> it owned the interaction and answered it
//   false -> not one of its customIds, try the next handler

const handlers = [
    require('../interactions/tickets'),
    require('../interactions/giveaways'),
    require('../interactions/buttonRoles'),
    require('../interactions/worldWar'),
    require('../interactions/embedBuilderModal'),
    require('../interactions/verifyVoiceTrap'),
]

async function dispatchInteraction(interaction) {
    // Slash commands and autocomplete stay with the command dispatcher.
    if (interaction.isChatInputCommand() || interaction.isAutocomplete())
        return false

    for (const handler of handlers) {
        try {
            const handled = await handler(interaction)
            if (handled === true) return true
        } catch (error) {
            // A crashing handler must not break the others or the process:
            // log it and keep routing.
            console.error(
                `[interactionRouter] ${handler.ID ?? 'handler'} failed:`,
                error?.message ?? error
            )
        }
    }
    return false
}

module.exports = { dispatchInteraction, handlers }
