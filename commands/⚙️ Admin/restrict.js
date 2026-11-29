const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js')
const { replyAction, replyError } = require('../../utils/embeds')
const { respondSafe } = require('../../utils/autocomplete')
const {
    parseCommandsInput,
    restrictUser,
    unrestrictUser,
    listRestrictions,
} = require('../../utils/commandAccess')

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

// /restrict — bot-owner-only, bot-wide command restrictions for a user.
//
// WHY bot-wide and not per-guild: fun, minecraft and several other commands
// work in every server the bot shares AND in DMs. A per-guild disable only
// stops the command in that one server, so an abusive user just moves on.
// A restriction document follows the user everywhere.
//
// `*` (written as "all") blocks every command except /restrict itself, so
// a blanket restriction can always be lifted by the owner.
//
// The command is ownerOnly, so it stays hidden from /help.

module.exports = {
    ownerOnly: true,

    data: new SlashCommandBuilder()
        .setName('restrict')
        .setDescription(
            'Restrict a user from using commands bot-wide (owner only)'
        )
        // Hidden from regular members; the runtime owner check is the real gate.
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addSubcommand((sub) =>
            sub
                .setName('add')
                .setDescription('Restrict a user from commands bot-wide')
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to restrict')
                        .setRequired(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('commands')
                        .setDescription('Comma-separated commands, or "all"')
                        .setRequired(true)
                        .setMaxLength(1000)
                        .setAutocomplete(true)
                )
                .addStringOption((option) =>
                    option
                        .setName('reason')
                        .setDescription('Why (shown to the user when blocked)')
                        .setRequired(false)
                        .setMaxLength(300)
                )
        )
        .addSubcommand((sub) =>
            sub
                .setName('remove')
                .setDescription('Lift all restrictions from a user')
                .addUserOption((option) =>
                    option
                        .setName('user')
                        .setDescription('User to unrestrict')
                        .setRequired(true)
                )
        )
        .addSubcommand((sub) =>
            sub.setName('list').setDescription('List every restricted user')
        ),

    async autocomplete(interaction) {
        const sub = interaction.options.getSubcommand()
        if (sub !== 'add') return respondSafe(interaction, [])
        const focused = interaction.options.getFocused().trim().toLowerCase()
        const known = [...interaction.client.commands.values()]
            .filter((c) => !c.ownerOnly && c.data?.name !== 'restrict')
            .map((c) => c.data.name)
        const choices = [
            { name: '⭐ all commands', value: 'all' },
            ...known.map((name) => ({ name: `/${name}`, value: name })),
        ].filter((c) => c.name.toLowerCase().includes(focused))
        return respondSafe(interaction, choices.slice(0, 25))
    },

    async execute(interaction) {
        // application.owner is null until fetched — the old check read the
        // cache and could reject the real owner after a restart.
        if (!(await isBotOwner(interaction))) {
            return replyError(
                interaction,
                'Only the bot owner can manage command restrictions.'
            )
        }

        const sub = interaction.options.getSubcommand()

        // ---- add ----
        if (sub === 'add') {
            const user = interaction.options.getUser('user')
            const rawCommands = interaction.options.getString('commands')
            const reason = interaction.options.getString('reason')
            const commands = parseCommandsInput(rawCommands)

            if (!commands.length) {
                return replyError(
                    interaction,
                    'Specify at least one command (or `all`) — e.g. `meme, 8ball`.'
                )
            }
            // Warn about unknown command names so typos never silently do
            // nothing. 'all' is exempt.
            if (commands[0] !== '*') {
                const unknown = commands.filter(
                    (name) => !interaction.client.commands.has(name)
                )
                if (unknown.length === commands.length) {
                    return replyError(
                        interaction,
                        `None of those commands exist (${unknown.join(', ')}).`
                    )
                }
            }

            await restrictUser({
                userId: user.id,
                commands,
                reason,
                setBy: interaction.user.id,
            })

            return replyAction(interaction, {
                color: 'warn',
                title: 'User restricted',
                description:
                    `<@${user.id}> is now restricted from **${commands[0] === '*' ? 'every command' : commands.map((c) => `\`/${c}\``).join(', ')}** — in every server and in DMs.` +
                    (reason ? `\nReason: ${reason}` : ''),
                user: interaction.user,
                client: interaction.client,
            })
        }

        // ---- remove ----
        if (sub === 'remove') {
            const user = interaction.options.getUser('user')
            await unrestrictUser(user.id)
            return replyAction(interaction, {
                color: 'success',
                title: 'Restrictions lifted',
                description: `<@${user.id}> can use commands normally again.`,
                user: interaction.user,
                client: interaction.client,
            })
        }

        // ---- list ----
        const restrictions = await listRestrictions()
        if (!restrictions.length) {
            return replyAction(interaction, {
                color: 'info',
                title: 'Restricted users',
                description: 'No bot-wide restrictions are set.',
                user: interaction.user,
                client: interaction.client,
            })
        }
        const lines = restrictions
            .map(
                (r) =>
                    `-# <@${r.userId}> — ${r.commands[0] === '*' ? 'all commands' : r.commands.map((c) => `\`/${c}\``).join(', ')}` +
                    (r.reason ? ` • ${r.reason}` : '')
            )
            .join('\n')
        return replyAction(interaction, {
            color: 'warn',
            title: `Restricted users (${restrictions.length})`,
            description: lines,
            user: interaction.user,
            client: interaction.client,
        })
    },
}
