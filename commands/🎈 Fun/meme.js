const { SlashCommandBuilder } = require('discord.js')
const fetch = require('node-fetch')
const { replyAction, replyError } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('meme')
        .setDescription('Fetches a random meme from r/memes'),

    async execute(interaction) {
        let meme
        try {
            // Ask for a batch so NSFW/spoiler posts can be skipped (this also runs in DMs and
            // servers the bot isn't in, where the channel's NSFW flag can't be checked).
            const res = await fetch('https://meme-api.com/gimme/memes/10', {
                timeout: 5000,
            })
            if (!res.ok) throw new Error(`HTTP ${res.status}`)
            const json = await res.json()
            meme = (json?.memes ?? []).find(
                (m) => m?.url && !m.nsfw && !m.spoiler
            )
        } catch (error) {
            console.error('[meme] fetch failed:', error.message)
            return replyError(
                interaction,
                "Couldn't fetch a meme right now. Try again in a moment."
            )
        }
        if (!meme)
            return replyError(
                interaction,
                "Couldn't find a safe meme right now. Try again!"
            )

        await replyAction(interaction, {
            color: 'info',
            title: `😂 ${meme.title}`.slice(0, 250),
            imageUrl: meme.url,
            footerText: `👍 ${meme.ups ?? 0} · r/${meme.subreddit} · [Open post](${meme.postLink})`,
            ephemeral: false,
        })
    },
}
