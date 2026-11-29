const fs = require('fs')
const path = require('path')

module.exports = (client) => {
    client.commands = new Map()

    const commandsPath = path.join(__dirname, '../commands')

    let commandCount = 0
    const categories = fs
        .readdirSync(commandsPath)
        .filter((entry) =>
            fs.statSync(path.join(commandsPath, entry)).isDirectory()
        )

    for (const category of categories) {
        const categoryPath = path.join(commandsPath, category)
        const commandFiles = fs
            .readdirSync(categoryPath)
            .filter((file) => file.endsWith('.js'))

        for (const file of commandFiles) {
            try {
                const command = require(path.join(categoryPath, file))
                if (!command?.data?.name) {
                    console.warn(
                        `[commandHandler] Skipping ${category}/${file}: no command.data.name`
                    )
                    continue
                }
                client.commands.set(command.data.name, { ...command, category })
                commandCount++
            } catch (error) {
                console.error(
                    `[commandHandler] Failed to load ${category}/${file}:`,
                    error.message
                )
            }
        }
    }

    console.log(
        global.styles.successColor(
            `✅ Loaded ${commandCount} commands across ${categories.length} categories.`
        )
    )
}
