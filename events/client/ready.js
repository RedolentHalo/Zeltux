const { Events } = require('discord.js')
const startGiveawayScheduler = require('../../functions/giveawayScheduler')
const serverStatusUpdater = require('../../functions/serverStatusUpdater')
const updateStatus = require('../../functions/statusRotation')
const startStatsLoop =
    require('../../functions/serverStatsService').startStatsLoop
// moderationScheduler exports an object ({ startModerationScheduler, ... }),
// so destructure — requiring it directly binds the module object, not the
// function, and the call below dies with "startModerationScheduler is not a
// function" at boot.
const {
    startModerationScheduler,
} = require('../../functions/moderationScheduler')
const { startReminderScheduler } = require('../../functions/reminderScheduler')
const fs = require('fs')
const path = require('path')
const pkg = require('../../package.json')
const { lavalink } = require('../../config.json')

// Start a background loop without letting a failure at boot become an
// unhandled rejection (or stop the other loops from starting).
const start = (label, fn) => {
    try {
        Promise.resolve(fn()).catch((err) =>
            console.error(
                `[ready] ${label} failed to start:`,
                err?.message ?? err
            )
        )
    } catch (err) {
        console.error(`[ready] ${label} failed to start:`, err?.message ?? err)
    }
}

module.exports = {
    name: Events.ClientReady,
    once: true,
    async execute(client) {
        start('giveaways', () => startGiveawayScheduler(client))
        start('server status', () => serverStatusUpdater(client))
        start('status rotation', () => updateStatus(client))
        start('server stats', () => startStatsLoop(client))
        start('moderation', () => startModerationScheduler(client))
        start('reminders', () => startReminderScheduler(client))
        // Temp voice rooms left behind by a restart.
        start('voice rooms', () =>
            require('../../functions/voiceService').cleanupOrphanRooms(client)
        )

        if (lavalink?.host) {
            start('lavalink', () =>
                client.lavalink.init({
                    id: client.user.id,
                    username: client.user.username,
                })
            )
            client.on('raw', (packet) => client.lavalink.sendRawData(packet))
        } else {
            console.warn(
                '⚠️ No Lavalink host in config.json — music commands are unavailable.'
            )
        }
        const commandFolderPath = path.join(__dirname, '../../commands')
        const categories = fs
            .readdirSync(commandFolderPath)
            .filter((file) =>
                fs.statSync(path.join(commandFolderPath, file)).isDirectory()
            )

        let categoryText = `${global.styles.accentColor('📂 Categories:')}\n`
        categories.forEach((category) => {
            categoryText += `    ${global.styles.primaryColor('🔸')} ${global.styles.commandColor(category)}\n`
        })

        const startTime = new Date().toLocaleString()
        const memoryUsage = (
            process.memoryUsage().heapUsed /
            1024 /
            1024
        ).toFixed(2)
        const serverCount = client.guilds.cache.size
        const userCount = client.guilds.cache.reduce(
            (acc, guild) => acc + guild.memberCount,
            0
        )

        const divider = global.styles.dividerColor(
            '═══════════════════════════════════════════════════════════════'
        )

        console.log(`\n${divider}`)

        console.log(
            `${global.styles.infoColor('🤖 Bot User       :')} ${global.styles.userColor(client.user.tag)}`
        )
        console.log(
            `${global.styles.infoColor('🌍 Servers        :')} ${global.styles.accentColor(serverCount)}`
        )
        console.log(
            `${global.styles.infoColor('👥 Total Users    :')} ${global.styles.successColor(userCount)}`
        )
        console.log(
            `${global.styles.infoColor('📡 Status         :')} ${global.styles.successColor('Online 🟢')}`
        )
        console.log(
            `${global.styles.infoColor('⏰ Started At     :')} ${global.styles.secondaryColor(startTime)}`
        )
        console.log(
            `${global.styles.infoColor('📦 Version        :')} ${global.styles.secondaryColor(`v${pkg.version}`)}`
        )
        console.log(
            `${global.styles.infoColor('🔧 Node.js        :')} ${global.styles.highlightColor(process.version)}`
        )
        console.log(
            `${global.styles.infoColor('💾 Memory Usage   :')} ${global.styles.errorColor(`${memoryUsage} MB`)}\n`
        )

        console.log(`${divider}`)
        console.log(`${categoryText}`)
        console.log(`${divider}`)
        console.log(`${global.styles.successColor('\n🚀 Bot is ready! 🚀')}`)
        console.log(`${divider}\n`)
    },
}
