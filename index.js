const { Client, GatewayIntentBits } = require('discord.js')
const { LavalinkManager } = require('lavalink-client')
const fs = require('fs')
const path = require('path')

if (!fs.existsSync(path.join(__dirname, 'config.json'))) {
    console.error(
        'config.json not found. Run `npm run setup` (or copy config.json.example) first.'
    )
    process.exit(1)
}
const config = require('./config.json')
const missingKeys = ['token', 'clientId', 'MongoDBURI'].filter(
    (k) => !config[k]
)
if (missingKeys.length) {
    console.error(
        `config.json is missing: ${missingKeys.join(', ')}. Run \`npm run setup\`.`
    )
    process.exit(1)
}
const { token, clientId, lavalink = {} } = config
const chalk = require('chalk')
const { autoPlayFunction } = require('./functions/autoPlay')

console.log(`
${chalk.red('███████╗')} ${chalk.green('███████╗')} ${chalk.blue('██╗  ')} ${chalk.yellow('████████╗')} ${chalk.magenta('██╗   ██╗')} ${chalk.cyan('██╗  ██╗')}
${chalk.red('╚══███╔╝')} ${chalk.green('██╔════╝')} ${chalk.blue('██║  ')} ${chalk.yellow('╚══██╔══╝')} ${chalk.magenta('██║   ██║')} ${chalk.cyan('╚██╗██╔╝')}
${chalk.red('  ███╔╝ ')} ${chalk.green('█████╗  ')} ${chalk.blue('██║     ')} ${chalk.yellow('██║   ')} ${chalk.magenta('██║   ██║')} ${chalk.cyan(' ╚███╔╝ ')}
${chalk.red(' ███╔╝  ')} ${chalk.green('██╔══╝  ')} ${chalk.blue('██║     ')} ${chalk.yellow('██║   ')} ${chalk.magenta('██║   ██║')} ${chalk.cyan(' ██╔██╗ ')}
${chalk.red('███████╗')} ${chalk.green('███████╗')} ${chalk.blue('███████╗')} ${chalk.yellow('██║   ')} ${chalk.magenta('╚██████╔╝')} ${chalk.cyan('██╔╝ ██╗')}
${chalk.red('╚══════╝')} ${chalk.green('╚══════╝')} ${chalk.blue('╚══════╝')} ${chalk.yellow('╚═╝    ')} ${chalk.magenta('╚═════╝ ')} ${chalk.cyan('╚═╝  ╚═╝')}
`)

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildPresences,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildModeration, // ban / unban logs
    ],
})

client.lavalink = new LavalinkManager({
    nodes: [
        {
            // No host configured → a placeholder node that is never connected
            // (ready.js skips init), so the bot still starts without music.
            authorization: lavalink.password || 'none',
            host: lavalink.host || 'localhost',
            port: Number(lavalink.port) || 2333,
            id: lavalink.name || 'main',
            autoChecks: { pluginValidations: false },
        },
    ],
    sendToShard: (guildId, payload) =>
        client.guilds.cache.get(guildId)?.shard?.send(payload),
    autoSkip: true,
    client: {
        id: clientId,
        username: 'Zeltux',
    },
    playerOptions: {
        onEmptyQueue: {
            destroyAfterMs: 30_000,
            autoPlayFunction: autoPlayFunction,
        },
    },
})

const styles = {
    successColor: chalk.bold.green,
    warningColor: chalk.bold.yellow,
    infoColor: chalk.bold.blue,
    commandColor: chalk.bold.cyan,
    userColor: chalk.bold.magenta,
    errorColor: chalk.red,
    highlightColor: chalk.bold.hex('#FFA500'),
    accentColor: chalk.bold.hex('#00FF7F'),
    secondaryColor: chalk.hex('#ADD8E6'),
    primaryColor: chalk.bold.hex('#FF1493'),
    dividerColor: chalk.hex('#FFD700'),
}

global.styles = styles

const handlerFiles = fs
    .readdirSync(path.join(__dirname, 'handlers'))
    .filter((file) => file.endsWith('.js'))
let counter = 0
for (const file of handlerFiles) {
    counter += 1
    const handler = require(`./handlers/${file}`)
    if (typeof handler === 'function') {
        handler(client)
    }
}
console.log(
    global.styles.successColor(`✅ Succesfully loaded ${counter} handlers`)
)
client.login(token)
