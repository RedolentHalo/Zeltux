// models/Reminder.js — personal reminders (/remind). New collection; nothing
// else depends on it.
const mongoose = require('mongoose')

const reminderSchema = new mongoose.Schema({
    userId: { type: String, required: true, index: true },
    guildId: { type: String, default: null },
    channelId: { type: String, default: null },
    text: { type: String, required: true, maxlength: 500 },
    remindAt: { type: Date, required: true, index: true },
    createdAt: { type: Date, default: Date.now },
})

module.exports = mongoose.model('Reminder', reminderSchema)
