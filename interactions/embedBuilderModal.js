// interactions/embedBuilderModal.js
// Submits the /embedbuilder modal and renders the custom embed.
//
// Moved out of events/modalHander.js (the file was literally called
// "modalHander") into the shared interaction router. When the embedbuilder
// command module exposes its own interactionCreate handler (the Components
// V2 renderer), that one is preferred — it used to be dead code because
// nothing ever invoked it. The legacy EmbedBuilder path stays as a fallback.

const { EmbedBuilder } = require('discord.js')
const { replyError } = require('../utils/embeds')

const ID = 'embedBuilderModal'

module.exports = handler
module.exports.ID = ID

async function handler(interaction) {
    if (!interaction.isModalSubmit()) return false
    if (interaction.customId !== 'embed_builder') return false

    // Preferred path: the command's own Components V2 renderer.
    const command = interaction.client.commands.get('embedbuilder')
    if (command?.interactionCreate) {
        try {
            await command.interactionCreate(interaction)
        } catch (error) {
            // Without this the router only logs it and the user sees "interaction failed".
            console.error('[embedBuilderModal] renderer failed:', error)
            await replyError(
                interaction,
                'Could not build that embed. Check your inputs and try again.'
            ).catch(() => {})
        }
        return true
    }

    // Fallback: legacy EmbedBuilder rendering.
    try {
        const title = interaction.fields.getTextInputValue('embed_title')
        const description =
            interaction.fields.getTextInputValue('embed_description')
        const color = interaction.fields.getTextInputValue('embed_color')
        const authorInput = interaction.fields.getTextInputValue('embed_author')
        const fieldsInput = interaction.fields.getTextInputValue('embed_fields')

        const embed = new EmbedBuilder()
            .setDescription(description)
            .setTimestamp()

        if (title) embed.setTitle(title)
        if (color) embed.setColor(color)

        if (authorInput) {
            const [authorName, authorUrl, authorIconUrl] =
                authorInput.split('|')
            embed.setAuthor({
                name: authorName,
                url: authorUrl || null,
                iconURL: authorIconUrl || null,
            })
        }

        if (fieldsInput && fieldsInput.trim()) {
            const fields = fieldsInput.split('\n').map((field) => {
                const [name, value, inline] = field.split('|')
                return {
                    name: name || '\u200b',
                    value: value || '\u200b',
                    inline: inline === 'true',
                }
            })
            embed.addFields(fields)
        }

        await interaction.reply({ embeds: [embed] })
    } catch (error) {
        console.error('[embedBuilderModal] Error creating embed:', error)
        await replyError(
            interaction,
            'Could not build that embed. Check your inputs (especially the color hex and field formatting) and try again.'
        ).catch(() => {})
    }
    return true
}
