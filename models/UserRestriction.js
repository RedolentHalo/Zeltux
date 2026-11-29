// models/UserRestriction.js
// Bot-wide command restrictions for individual users, set with /restrict
// (bot owner only). Stored per USER (not per guild) on purpose: fun,
// minecraft and other commands work in every server and in DMs, so a
// per-guild disable cannot stop an abusive user — this document follows
// them everywhere the bot is present.
//
// commands: ['*'] blocks every command (except /restrict itself, so the
// owner can always lift the restriction); otherwise a list of command
// names, e.g. ['meme', '8ball'].

const { Schema, model } = require('mongoose')

const userRestrictionSchema = new Schema(
    {
        userId: { type: String, required: true, unique: true, index: true },
        commands: [{ type: String }],
        reason: { type: String, default: null },
        setBy: { type: String, default: null },
    },
    { timestamps: true }
)

module.exports = model('UserRestriction', userRestrictionSchema)
