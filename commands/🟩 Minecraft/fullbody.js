const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
} = require('discord.js')
const { buildContainer, replyError } = require('../../utils/embeds')

// Try mc-heads.net first; fall back to mineskin.eu if it returns a non-image
// (mc-heads.net is currently 403'ing Cloudflare for many hosts). Each probe is
// capped so a hung host can't stall the command.
async function fetchWithFallback(primaryUrl, fallbackUrl) {
    for (const url of [primaryUrl, fallbackUrl]) {
        try {
            const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
            if (
                res.ok &&
                res.headers.get('content-type')?.startsWith('image/')
            ) {
                return url
            }
        } catch {}
    }
    return null
}

// Java usernames (3-16 word chars) or UUIDs; anything else would be injected into the URL path.
const VALID_NAME = /^(?:\w{1,16}|[0-9a-f]{32}|[0-9a-f-]{36})$/i

module.exports = {
    data: new SlashCommandBuilder()
        .setName('fullbody')
        .setDescription('Generate a Minecraft player full body')
        .addStringOption((option) =>
            option
                .setName('username')
                .setDescription('Minecraft username to fetch player body for')
                .setRequired(true)
                .setMaxLength(36)
        ),

    async execute(interaction) {
        const username = interaction.options.getString('username').trim()
        if (!VALID_NAME.test(username)) {
            return replyError(
                interaction,
                'That is not a valid Minecraft username or UUID.'
            )
        }
        // Two image probes can take longer than Discord's 3 s reply window.
        await interaction.deferReply()

        const primaryUrl = `https://mc-heads.net/player/${username}/256`
        const fallbackUrl = `https://mineskin.eu/armor/body/${username}/256`
        const bodyUrl = await fetchWithFallback(primaryUrl, fallbackUrl)

        if (!bodyUrl) {
            return replyError(
                interaction,
                `Could not fetch a full body render for **${username}** from mc-heads.net or mineskin.eu. Check the username and try again.`
            )
        }

        const downloadButton = new ActionRowBuilder().addComponents(
            new ButtonBuilder()
                .setLabel('Download Player body')
                .setStyle(ButtonStyle.Link)
                .setURL(bodyUrl)
        )

        const { containers, flags } = buildContainer({
            color: 'error',
            title: `👤 Minecraft Player Full Body`,
            description: `Player: \`${username}\``,
            imageUrl: bodyUrl,
        })

        await interaction.editReply({
            components: [...containers, downloadButton],
            flags,
        })
    },
}
