// utils/userInstall.js
// Discord User-Installed Apps: which commands can be installed BY USERS
// and used anywhere — in every server (even where the bot is not a member)
// and in DMs.
//
// How it works: handlers/deployCommands.js registers every command below
// with BOTH integration types (guild install + user install) and all three
// interaction contexts (guild, bot DM, private channel). Everything else
// stays guild-only exactly as before.
//
// What qualifies a command for this list:
//   - replies-and-done or self-contained UI (buttons/selects on the reply)
//   - NO guild dependency: no member lookups, per-guild DB state, guild
//     permissions, guild channels or guild-configured targets
//   - state it does keep is per-USER (e.g. /todo) or stateless (API lookups)
//
// Adding a command here later? Make sure its execute() never assumes
// interaction.guild / interaction.member exist — those are null in DMs and
// in "user-app" invocations from servers the bot is not in.

const {
    ApplicationIntegrationType,
    InteractionContextType,
} = require('discord.js')

// Command names that ship user-installable in this build.
const USER_INSTALLABLE = [
    // Fun — self-contained games, jokes and lookups
    '8ball',
    'catfact',
    'coinflip',
    'dadjoke',
    'dogfact',
    'hack',
    'joke',
    'lovecalc',
    'meme',
    'pp',
    'randomnumber',
    'rps',
    'slots',
    'trivia',

    // Minecraft — stateless skin/avatar/status lookups
    'achievement',
    'bodyavatar',
    'fullbody',
    'headavatar',
    'playerhead',
    'serverstatus',
    'skin',

    // Utility — stateless or per-user
    'calculator',
    'define',
    'todo',
    'translate',
    'weather',

    // Info — bot-wide information + the help browser
    'avatar',
    'botinfo',
    'ping',

    // New fun/utility additions — self-contained, no guild state
    'tictactoe',
    'wouldyourather',
]

const USER_INSTALLABLE_SET = new Set(USER_INSTALLABLE)

/** Is this command user-installable? (by command name) */
function isUserInstallable(commandName) {
    return USER_INSTALLABLE_SET.has(String(commandName ?? ''))
}

/**
 * Mark a SlashCommandBuilder as usable as BOTH a normal guild command and a
 * user-installed app: guild install + user install, guild + bot-DM + private
 * channel contexts. Mutates and returns the builder.
 */
function applyUserInstall(builder) {
    if (!builder || typeof builder.setIntegrationTypes !== 'function') {
        return builder
    }
    return builder
        .setIntegrationTypes(
            ApplicationIntegrationType.GuildInstall,
            ApplicationIntegrationType.UserInstall
        )
        .setContexts(
            InteractionContextType.Guild,
            InteractionContextType.BotDM,
            InteractionContextType.PrivateChannel
        )
}

module.exports = {
    USER_INSTALLABLE,
    isUserInstallable,
    applyUserInstall,
}
