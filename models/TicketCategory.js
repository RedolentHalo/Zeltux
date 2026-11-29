const mongoose = require('mongoose')

// Per-guild ticket categories. Each category carries its own description,
// emoji, helper roles, color and an optional required reason — used by the
// ticket panel, the ticket channel welcome embed and the per-category
// helper-role fallback.
//
// Role model:
//   - TicketSettings.supportRoleIds = the single "ticket admin" role(s):
//     access to every ticket in the guild.
//   - TicketCategory.helperRoles    = per-category helpers: see this
//     category's tickets only. Falls back to no extra roles.
const ticketCategorySchema = new mongoose.Schema(
    {
        guildId: { type: String, required: true },
        name: { type: String, required: true },
        description: { type: String, required: true },
        emoji: { type: String, default: '🎫' },
        // Per-category helpers (in addition to the global ticket admins).
        helperRoles: [{ type: String }],
        // Kept for backwards compatibility with older panels; new code uses
        // helperRoles (same behaviour: category-specific staff).
        supportRoles: [{ type: String }],
        color: { type: String, default: '#DDA0DD' },
        // Per-category override. null inherits the global ticket setting.
        requireReason: { type: Boolean, default: null },
    },
    { timestamps: true }
)

ticketCategorySchema.index({ guildId: 1, name: 1 }, { unique: true })

module.exports = mongoose.model('TicketCategory', ticketCategorySchema)
