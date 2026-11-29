// models/VerifySession.js
// Captcha challenge session for the verification gate.
// One document per pending captcha: expected answer, attempt count, expiry.
const { Schema, model } = require('mongoose')

const VerifySessionSchema = new Schema({
    guildId: { type: String, required: true, index: true },
    userId: { type: String, required: true, index: true },
    expected: { type: String, required: true }, // expected captcha answer (lowercased)
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    channelId: { type: String, default: null }, // verify-channel id (for fallback ping)
    messageId: { type: String, default: null }, // the ephemeral captcha prompt message id
    expiresAt: { type: Date, required: true }, // 5-minute TTL
    verified: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
})

VerifySessionSchema.index({ guildId: 1, userId: 1, verified: 1 })
// TTL index: mongo auto-deletes expired sessions so stale captchas don't pile up.
VerifySessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

module.exports = model('VerifySession', VerifySessionSchema)
