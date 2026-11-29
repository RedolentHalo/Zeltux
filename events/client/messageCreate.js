const { Events, MessageFlags } = require('discord.js')
const {
    handleMessage: handleTrapMessage,
} = require('../../functions/trapHandler')
const { buildContainer } = require('../../utils/embeds')

// Slash-command mentions (</help:id>) — fetched once, not on every @mention.
let commandIds = null
async function mentionFor(client, name) {
    if (!commandIds) {
        const cmds = await client.application.commands.fetch().catch(() => null)
        if (cmds) commandIds = new Map(cmds.map((c) => [c.name, c.id]))
    }
    const id = commandIds?.get(name)
    return id ? `</${name}:${id}>` : `\`/${name}\``
}

module.exports = {
    name: Events.MessageCreate,
    once: false,
    async execute(message) {
        if (!message.guild || message.author.bot) return

        // Trap channel watchdog (per-guild "do-not-type" trap). The handler
        // itself checks whether this guild has a trap channel configured.
        await handleTrapMessage(message, message.client).catch((err) =>
            console.error('[trap] handler failed:', err.message)
        )

        // @mentioning the bot (and nothing else) replies with where to start.
        if (
            !new RegExp(`^<@!?${message.client.user.id}>\\s*$`).test(
                message.content
            )
        )
            return

        const [help, guide] = await Promise.all([
            mentionFor(message.client, 'help'),
            mentionFor(message.client, 'guide'),
        ])
        const { containers } = buildContainer({
            color: 'brand',
            description: `👋 Hey ${message.author}! I use slash commands.\n📖 ${help} — browse every command\n🚀 ${guide} — set me up step by step`,
        })
        message
            .reply({
                components: containers,
                flags: MessageFlags.IsComponentsV2,
                allowedMentions: { repliedUser: false, parse: [] },
            })
            .catch(() => {})
    },
}
