const { REST, Routes } = require('discord.js')
const fs = require('fs')
const path = require('path')
const { clientId, token } = require('../config.json')
const { isUserInstallable, applyUserInstall } = require('../utils/userInstall')

/**
 * Collect every command's registration JSON.
 *
 * Commands listed in utils/userInstall.js (fun, Minecraft, utility, info —
 * the ones with no guild dependency) are registered with BOTH integration
 * types (guild install + USER install) and all three contexts (guild, bot
 * DM, private channel), so members can add the bot to their own account and
 * use those commands in any server and in DMs. Everything else stays
 * guild-only, unchanged.
 *
 * Exported separately from the REST call so it can be unit-tested offline.
 */
function collectCommandJson(commandsDir = path.join(__dirname, '../commands')) {
    const commands = []
    let userInstallableCount = 0

    fs.readdirSync(commandsDir).forEach((category) => {
        const categoryPath = path.join(commandsDir, category)
        if (!fs.statSync(categoryPath).isDirectory()) return
        const commandFiles = fs
            .readdirSync(categoryPath)
            .filter((file) => file.endsWith('.js'))

        for (const file of commandFiles) {
            const command = require(path.join(categoryPath, file))
            if (isUserInstallable(command?.data?.name)) {
                applyUserInstall(command.data)
                userInstallableCount++
            }
            commands.push(command.data.toJSON())
        }
    })

    return { commands, userInstallableCount }
}

module.exports = async () => {
    const { commands, userInstallableCount } = collectCommandJson()

    const rest = new REST({ version: '10' }).setToken(token)

    try {
        console.log(
            global.styles.warningColor(
                '🔄 Started refreshing application (/) commands.'
            )
        )

        await rest.put(Routes.applicationCommands(clientId), { body: commands })

        console.log(
            global.styles.commandColor(
                `✅ Successfully reloaded application (/) commands — ` +
                    `${userInstallableCount} user-installable (fun, Minecraft, utility & info).`
            )
        )
    } catch (error) {
        console.error(global.styles.errorColor(error))
    }
}

module.exports.collectCommandJson = collectCommandJson
