const { Schema, model } = require('mongoose')

// Button-role panels. A panel is a named set of self-assignable role buttons
// rendered as a Components V2 container, created and managed with /buttonrole.
const buttonRoleSchema = new Schema(
    {
        guildId: {
            type: String,
            required: true,
            index: true,
        },
        panelName: {
            type: String,
            required: true,
        },
        // Panel appearance: { title, description, footer, imageUri, color }
        panelData: {
            type: Object,
            required: true,
        },
        buttons: [
            {
                label: String,
                roleId: String,
                // Primary | Secondary | Success | Danger
                style: String,
                customId: String,
                emoji: String,
            },
        ],
        channelId: {
            type: String,
            required: true,
        },
    },
    { timestamps: true }
)

buttonRoleSchema.index({ guildId: 1, panelName: 1 }, { unique: true })

const ButtonRole = model('ButtonRole', buttonRoleSchema)

module.exports = ButtonRole
