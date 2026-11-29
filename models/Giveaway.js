const { Schema, model } = require('mongoose')

const GiveawaySchema = new Schema({
    guildId: { type: String, required: true, index: true },
    channelId: { type: String, required: true },
    messageId: { type: String, required: true, index: true },
    prize: { type: String, required: true },
    winnerCount: { type: Number, default: 1, min: 1 },
    startTime: { type: Date, default: Date.now },
    endTime: { type: Date, required: true },
    hostedBy: { type: String, required: true },
    participants: [{ type: String }], // user IDs who clicked Join
    winners: [{ type: String }], // filled when ended
    ended: { type: Boolean, default: false },
    ongoing: { type: Boolean, default: true },
    requiredRoleId: { type: String, default: null }, // optional role requirement
    description: { type: String, default: null }, // optional description
    thumbnailUrl: { type: String, default: null }, // optional prize image
})

GiveawaySchema.index({ guildId: 1, ongoing: 1 })
GiveawaySchema.index({ ended: 1, ongoing: 1 })

module.exports = model('Giveaway', GiveawaySchema)
