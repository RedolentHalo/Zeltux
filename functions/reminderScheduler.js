// functions/reminderScheduler.js — delivers due /remind reminders.
// DM first; if DMs are closed, ping the user in the channel they set it in.
const { MessageFlags } = require('discord.js')
const Reminder = require('../models/Reminder')
const { buildContainer } = require('../utils/embeds')

const INTERVAL_MS = 30_000
let running = false

async function deliverDue(client) {
    if (running) return // never overlap a slow pass
    running = true
    try {
        const due = await Reminder.find({ remindAt: { $lte: new Date() } })
            .sort({ remindAt: 1 })
            .limit(100)
            .lean()
        for (const r of due) {
            // Claim first so a reminder can never be delivered twice.
            const { deletedCount } = await Reminder.deleteOne({ _id: r._id })
            if (!deletedCount) continue

            const card = (mention) =>
                buildContainer({
                    color: 'info',
                    title: '⏰ Reminder',
                    description: mention ? `<@${r.userId}> ${r.text}` : r.text,
                    footerText: `Set <t:${Math.floor(new Date(r.createdAt).getTime() / 1000)}:R>`,
                }).containers

            const user = await client.users.fetch(r.userId).catch(() => null)
            const dm =
                user &&
                (await user
                    .send({
                        components: card(false),
                        flags: MessageFlags.IsComponentsV2,
                    })
                    .catch(() => null))
            if (dm || !r.channelId) continue

            // DMs closed: ping them where they set it (mentions in V2 text do notify).
            const channel = await client.channels
                .fetch(r.channelId)
                .catch(() => null)
            if (!channel?.isTextBased?.()) continue
            await channel
                .send({
                    components: card(true),
                    flags: MessageFlags.IsComponentsV2,
                    allowedMentions: { users: [r.userId] },
                })
                .catch(() => {})
        }
    } catch (err) {
        console.error('[reminders] delivery failed:', err.message)
    } finally {
        running = false
    }
}

function startReminderScheduler(client) {
    deliverDue(client)
    setInterval(() => deliverDue(client), INTERVAL_MS)
}

module.exports = { startReminderScheduler, deliverDue }
