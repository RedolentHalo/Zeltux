const fs = require('fs')
const path = require('path')

// Async handlers that throw must not become unhandled rejections.
const run = (label, fn) => {
    try {
        const result = fn()
        if (result && typeof result.catch === 'function') {
            result.catch((error) => console.error(`[event:${label}]`, error))
        }
    } catch (error) {
        console.error(`[event:${label}]`, error)
    }
}

module.exports = (client) => {
    const eventsPath = path.join(__dirname, '../events')
    let count = 0
    let failed = 0

    // A broken event file is skipped with a warning instead of killing the
    // whole boot (same guarantee commandHandler gives commands). A missing
    // event handler degrades one feature; a crashed require kills the bot.
    const safeRequire = (filePath) => {
        try {
            return require(filePath)
        } catch (error) {
            failed++
            console.warn(
                global.styles.errorColor(
                    `⚠ Skipping event file ${path.relative(eventsPath, filePath)}: ${error.message}`
                )
            )
            return null
        }
    }

    const loadEvents = (dir) => {
        const files = fs.readdirSync(dir)

        files.forEach((file) => {
            const filePath = path.join(dir, file)
            const stat = fs.lstatSync(filePath)

            if (stat.isDirectory()) {
                if (file === 'lavalink') {
                    const lavalinkFiles = fs.readdirSync(filePath)
                    lavalinkFiles.forEach((lavalinkFile) => {
                        if (lavalinkFile.endsWith('.js')) {
                            const event = safeRequire(
                                path.join(filePath, lavalinkFile)
                            )
                            if (!event?.name) return

                            try {
                                if (event.isNodeEvent) {
                                    client.lavalink.nodeManager.on(
                                        event.name,
                                        (...args) =>
                                            run(`lavalink:${event.name}`, () =>
                                                event.execute(client, ...args)
                                            )
                                    )
                                } else {
                                    client.lavalink.on(event.name, (...args) =>
                                        run(`lavalink:${event.name}`, () =>
                                            event.execute(client, ...args)
                                        )
                                    )
                                }
                                count++
                            } catch (error) {
                                failed++
                                console.warn(
                                    global.styles.errorColor(
                                        `⚠ Could not register ${lavalinkFile}: ${error.message}`
                                    )
                                )
                            }
                        }
                    })
                } else {
                    loadEvents(filePath)
                }
            } else if (file.endsWith('.js')) {
                const event = safeRequire(filePath)
                if (!event?.name) return

                try {
                    if (event.once) {
                        client.once(event.name, (...args) =>
                            run(file, () => event.execute(...args))
                        )
                    } else {
                        client.on(event.name, (...args) =>
                            run(file, () => event.execute(...args))
                        )
                    }
                    count++
                } catch (error) {
                    failed++
                    console.warn(
                        global.styles.errorColor(
                            `⚠ Could not register ${file}: ${error.message}`
                        )
                    )
                }
            }
        })
    }

    loadEvents(eventsPath)

    const summary = `✅ Successfully loaded ${count} events`
    const message =
        failed > 0
            ? `${summary} (${failed} skipped — see warnings above)`
            : summary
    console.log(global.styles.successColor(message))
}
