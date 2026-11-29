const { SlashCommandBuilder } = require('discord.js')
const fetch = require('node-fetch')
const { weatherApi } = require('./../../config.json')
const { replyAction, replyError, replyWarn } = require('../../utils/embeds')

module.exports = {
    data: new SlashCommandBuilder()
        .setName('weather')
        .setDescription('Get the current weather for a location.')
        .addStringOption((option) =>
            option
                .setName('location')
                .setDescription('The location to get the weather for')
                .setRequired(true)
                .setMaxLength(100)
        ),
    async execute(interaction) {
        const location = interaction.options.getString('location')
        if (!weatherApi) {
            return replyError(
                interaction,
                'Weather is not configured on this bot.'
            )
        }
        await interaction.deferReply()

        let data
        try {
            // https: the API key is part of the query string.
            const res = await fetch(
                `https://api.weatherapi.com/v1/current.json?key=${encodeURIComponent(weatherApi)}&q=${encodeURIComponent(location)}`,
                { timeout: 8000 }
            )
            data = await res.json().catch(() => null)
            // weatherapi answers 400 + error code 1006 for unknown locations
            if (data?.error?.code === 1006) {
                return replyWarn(
                    interaction,
                    'No location matches that name. Try a different one.'
                )
            }
            if (!res.ok || !data?.current)
                throw new Error(data?.error?.message || `HTTP ${res.status}`)
        } catch (error) {
            console.error('[weather] lookup failed:', error.message)
            return replyError(
                interaction,
                'Could not fetch the weather right now. Please try again later.'
            )
        }

        const { location: loc, current: cur } = data
        const place = [loc.name, loc.region, loc.country]
            .filter(Boolean)
            .join(', ')
        const icon = cur.condition?.icon?.replace(/^\/\//, 'https://') // API returns protocol-relative URLs

        return replyAction(interaction, {
            color: 'info',
            title: `🌤️ ${place}`,
            description: `**${cur.temp_c}°C** · ${cur.condition?.text ?? 'Unknown'}`,
            thumbnailUrl: icon,
            fields: [
                {
                    name: 'Feels like',
                    value: `**${cur.feelslike_c}°C**`,
                    inline: true,
                },
                {
                    name: 'Humidity',
                    value: `**${cur.humidity}%**`,
                    inline: true,
                },
                {
                    name: 'Wind',
                    value: `**${cur.wind_kph} kph** ${cur.wind_dir ?? ''}`.trim(),
                    inline: true,
                },
                { name: 'Local time', value: `\`${loc.localtime}\`` },
            ],
            ephemeral: false,
        })
    },
}
