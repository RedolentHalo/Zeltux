<div align="center">

# Zeltux

**An open-source, multi-server Discord bot for music, moderation, tickets, leveling and community engagement.**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![discord.js](https://img.shields.io/badge/discord.js-v14-5865F2?logo=discord&logoColor=white)](https://discord.js.org/)
[![MongoDB](https://img.shields.io/badge/MongoDB-mongoose-47A248?logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![CI](https://github.com/RedolentHalo/Zeltux/actions/workflows/ci.yml/badge.svg)](https://github.com/RedolentHalo/Zeltux/actions/workflows/ci.yml)

<a href="https://discord.gg/M7zYS7vwJW"><img src="https://discord.com/api/guilds/1077990533802229760/widget.png?style=banner2" alt="Join the Zeltux support server"></a>

</div>

---

## Table of contents

- [Features](#features)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Discord application setup](#discord-application-setup)
- [Setting up the bot in your server](#setting-up-the-bot-in-your-server)
- [Commands](#commands)
- [Project structure](#project-structure)
- [Ticket transcripts (Cloudflare Worker)](#ticket-transcripts-cloudflare-worker)
- [Upgrading an existing install](#upgrading-an-existing-install)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

## Features

| Module                 | Highlights                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 🎵 **Music**           | Lavalink playback, search menu, queue management, audio filters, autoplay, saved playlists, live-synced lyrics, per-server DJ/music settings |
| 🎫 **Tickets**         | Panels with buttons or a select menu, per-category support roles/emoji/colors, claim / close / transfer / ban, HTML transcripts              |
| 🔨 **Moderation**      | Ban (with timed auto-unban), kick, timeout, warn, persistent case history, lock/unlock, nuke, bulk clear                                     |
| 📈 **Leveling**        | XP and levels, leaderboard, level roles, rank cards, configurable XP rate and level-up channel                                               |
| ✅ **Verification**    | Captcha verification, voice-trap flow, "do-not-type" trap channel with statistics                                                            |
| 👋 **Welcome & roles** | Custom welcome images/messages, autoroles, button-role panels                                                                                |
| 📜 **Server logs**     | Message, member, role, channel, thread, voice, ban and boost logs                                                                            |
| 🎉 **Community**       | Giveaways, polls, reminders, to-do lists, dynamic voice channels, embed builder                                                              |
| 🎈 **Fun**             | Games (tic-tac-toe, RPS, slots, trivia, guess the number, WorldWar), memes, jokes and more                                                   |
| 🟩 **Minecraft**       | Skin / head / body renders, achievement generator, live server-status monitoring                                                             |
| 🧩 **Modular**         | Turn whole modules or single commands off per server with `/modules`                                                                         |

Everything is stored in MongoDB and configured **per server**, so one running instance can serve any number of guilds.

## Requirements

- [Node.js](https://nodejs.org/) **18 or newer**
- A [MongoDB](https://www.mongodb.com/) database (a free [Atlas](https://www.mongodb.com/atlas) cluster works fine)
- A Discord application and bot token (see [Discord application setup](#discord-application-setup))
- _Optional:_ a [Lavalink](https://lavalink.dev/) v4 server for music
- _Optional:_ a [WeatherAPI](https://www.weatherapi.com/) key for `/weather`
- _Optional:_ a free Cloudflare account to host ticket transcripts as web links ([guide](cloudflare-worker/README.md))

No build tools are needed; image generation uses `@napi-rs/canvas`, which ships prebuilt binaries.

## Quick start

```bash
# 1. Clone
git clone https://github.com/RedolentHalo/Zeltux.git
cd Zeltux

# 2. Install dependencies
npm install

# 3. Create config.json (interactive)
npm run setup

# 4. Start the bot
npm start
```

Slash commands are registered automatically on startup.

Prefer to configure by hand? Copy the example file and fill it in:

```bash
cp config.json.example config.json
```

## Configuration

All global settings live in `config.json` in the project root. **This file contains secrets and is git-ignored. Never commit it.** Per-server settings are stored in MongoDB and managed through slash commands.

| Key                | Required | Description                                                                                                                                                  |
| ------------------ | :------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `token`            |    ✅    | Bot token from the [Developer Portal](https://discord.com/developers/applications)                                                                           |
| `clientId`         |    ✅    | Application (client) ID                                                                                                                                      |
| `MongoDBURI`       |    ✅    | MongoDB connection string                                                                                                                                    |
| `weatherApi`       |    ➖    | WeatherAPI key; `/weather` reports it is unconfigured without one                                                                                            |
| `logsChannelId`    |    ➖    | Channel where the bot owner is notified of joins/leaves of servers                                                                                           |
| `statuses`         |    ➖    | Rotating presence. Each entry is `{ "type": "Playing", "state": "..." }`. Supports `{serverCount}` and `{userCount}`                                         |
| `lavalink`         |    ➖    | `host`, `port`, `name`, `password` of your Lavalink node. Without a host the bot still starts and music commands say they are unavailable                    |
| `transcriptWorker` |    ➖    | `url` + `token` of the [transcript worker](cloudflare-worker/README.md) that hosts ticket transcripts. Without it, transcripts are sent as a file attachment |

See [`config.json.example`](config.json.example) for the full shape.

## Discord application setup

1. Create an application in the [Developer Portal](https://discord.com/developers/applications) and add a **Bot**.
2. Under **Bot → Privileged Gateway Intents**, enable all three:
    - **Presence Intent**
    - **Server Members Intent**
    - **Message Content Intent**
3. Invite the bot with the `bot` and `applications.commands` scopes. Granting **Administrator** is the simplest option; otherwise grant the permissions for the modules you use (manage roles/channels/messages, ban/kick/moderate members, connect/speak, and so on).
4. After the bot joins, drag the **Zeltux** role **above** every role it should hand out or moderate.

## Setting up the bot in your server

Run **`/guide`**. It is an interactive walkthrough of every module (leveling, welcome, verification, moderation, logs, tickets, giveaways, music, Minecraft) that tells you which commands to run, in order.

- `/help` lists only the commands you are allowed to use
- `/modules` turns modules or individual commands on and off
- `/botconfig` shows the current configuration for the server

## Commands

<details>
<summary>🎵 <strong>Music</strong></summary>
<br>

| Command       | Description                                    |
| ------------- | ---------------------------------------------- |
| `/play`       | Play a song or playlist from supported sources |
| `/search`     | Search for a song and pick it from a menu      |
| `/queue`      | View and manage the queue                      |
| `/nowplaying` | Show the current track                         |
| `/lyrics`     | Live-synced lyrics for the current song        |
| `/controls`   | Playback controls                              |
| `/loop`       | Set the loop mode                              |
| `/filters`    | Toggle audio filters                           |
| `/autoplay`   | Toggle autoplay                                |
| `/playlist`   | Manage your saved playlists                    |

</details>

<details>
<summary>ℹ️ <strong>Info</strong></summary>
<br>

| Command       | Description                                    |
| ------------- | ---------------------------------------------- |
| `/help`       | Help menu with every command you can use       |
| `/guide`      | Interactive server-setup guide                 |
| `/botinfo`    | Bot info card with live system status          |
| `/botconfig`  | The complete bot configuration for this server |
| `/ping`       | Check the bot's response time                  |
| `/avatar`     | Full-size avatar with PNG/WEBP/GIF links       |
| `/roleinfo`   | Detailed information about a role              |
| `/serverinfo` | Information about the server                   |
| `/userinfo`   | Information about a user                       |

</details>

<details>
<summary>🎫 <strong>Tickets</strong></summary>
<br>

| Command           | Description                                                                  |
| ----------------- | ---------------------------------------------------------------------------- |
| `/ticketsetup`    | Configure the ticket system (support roles, naming, welcome message, reason) |
| `/ticketcategory` | Manage ticket categories (description, emoji, support role, color)           |
| `/createpanel`    | Create a ticket panel with buttons or a select menu                          |
| `/ticket`         | Ticket management: claim, close, transfer, ban                               |

</details>

<details>
<summary>🎮 <strong>General</strong></summary>
<br>

| Command        | Description                                     |
| -------------- | ----------------------------------------------- |
| `/level`       | Check your level and XP                         |
| `/leaderboard` | View the server leaderboard                     |
| `/voice`       | Control your dynamic voice channel              |
| `/trap`        | Manage the do-not-type trap and view statistics |

</details>

<details>
<summary>🎈 <strong>Fun</strong></summary>
<br>

| Command                 | Description                               |
| ----------------------- | ----------------------------------------- |
| `/8ball`                | Ask the Magic 8 Ball                      |
| `/catfact` · `/dogfact` | Random animal facts                       |
| `/coinflip`             | Flip a coin                               |
| `/dadjoke` · `/joke`    | Random jokes                              |
| `/guessnumber`          | Start a guessing game in a channel        |
| `/hack`                 | Prank command: "hack" another member      |
| `/lovecalc`             | Love score between two members            |
| `/meme`                 | A random meme                             |
| `/pp`                   | Measure... something                      |
| `/randomnumber`         | Generate a random number                  |
| `/rps`                  | Rock paper scissors                       |
| `/slots`                | Slot machine                              |
| `/tictactoe`            | Tic-tac-toe vs a friend or the bot        |
| `/trivia`               | Trivia question                           |
| `/wouldyourather`       | "Would you rather" with live vote buttons |
| `/worldwar`             | Manage the WorldWar game                  |

</details>

<details>
<summary>🔨 <strong>Moderation</strong></summary>
<br>

| Command                    | Description                                              |
| -------------------------- | -------------------------------------------------------- |
| `/ban`                     | Ban a member, with optional duration and automatic unban |
| `/unban`                   | Unban a member                                           |
| `/kick`                    | Kick a member                                            |
| `/timeout` · `/untimeout`  | Apply or remove a timeout                                |
| `/warn` · `/warnings`      | Warn a user, or view their warnings                      |
| `/history`                 | A member's full moderation history                       |
| `/case`                    | View or delete a single moderation case                  |
| `/clear`                   | Bulk-delete messages                                     |
| `/nick`                    | Change a nickname                                        |
| `/addrole` · `/removerole` | Give or remove a role                                    |
| `/lock` · `/unlock`        | Lock or unlock a channel                                 |
| `/nuke`                    | Wipe a channel by cloning it fresh                       |

</details>

<details>
<summary>🪛 <strong>Utility</strong></summary>
<br>

| Command         | Description                                                           |
| --------------- | --------------------------------------------------------------------- |
| `/calculator`   | Perform calculations                                                  |
| `/define`       | Look up a word                                                        |
| `/embedbuilder` | Build a custom embed with an interactive modal                        |
| `/poll`         | Native Discord poll (2-10 answers, up to 32 days)                     |
| `/remind`       | Personal DM reminders (`me`, `list`, `cancel`); they survive restarts |
| `/slowmode`     | Set or disable channel slowmode                                       |
| `/todo`         | Manage your personal to-do list                                       |
| `/translate`    | Translate text between languages                                      |
| `/weather`      | Check the weather for a location                                      |

</details>

<details>
<summary>⚙️ <strong>Admin</strong></summary>
<br>

| Command          | Description                                                   |
| ---------------- | ------------------------------------------------------------- |
| `/autorole`      | Roles assigned automatically to new members                   |
| `/buttonrole`    | Create and manage self-assignable role panels                 |
| `/giveaway`      | Create and manage giveaways                                   |
| `/leveladmin`    | Configure the leveling system                                 |
| `/modules`       | Enable or disable modules and single commands                 |
| `/musicsettings` | Configure music: DJ role, default volume and skip voting      |
| `/restrict`      | Restrict a user from using commands bot-wide (bot owner only) |
| `/serverlogs`    | Configure the server-log channel and categories               |
| `/serverstats`   | Configure the live server report card                         |
| `/verify`        | Manage the captcha verification system                        |
| `/welcome`       | Set up custom welcome messages                                |
| `/reload`        | Hot-reload commands (bot owner only, hidden from `/help`)     |

</details>

<details>
<summary>🟩 <strong>Minecraft</strong></summary>
<br>

| Command                       | Description                            |
| ----------------------------- | -------------------------------------- |
| `/achievement`                | Generate a Minecraft achievement image |
| `/addserverstatus`            | Monitor a Minecraft server             |
| `/listserverstatus`           | List monitored servers                 |
| `/removeserverstatus`         | Stop monitoring a server               |
| `/serverstatus`               | Check the status of a monitored server |
| `/skin`                       | View a player's skin                   |
| `/playerhead` · `/headavatar` | Head renders                           |
| `/bodyavatar` · `/fullbody`   | Body renders                           |

</details>

## Project structure

```
Zeltux/
├── index.js              # Entry point: client, Lavalink manager, handler loader
├── setup.js              # Interactive config.json generator (npm run setup)
├── config.json.example   # Template for config.json
├── commands/             # Slash commands, one folder per category
├── events/               # Discord, Lavalink and server-log event listeners
├── handlers/             # Command/event loaders, database, command deployment
├── interactions/         # Buttons, modals and select-menu handlers
├── functions/            # Services and schedulers (giveaways, reminders, tickets…)
├── models/               # Mongoose schemas
├── utils/                # Shared helpers, canvas rendering, fonts and images
└── cloudflare-worker/    # Optional ticket-transcript hosting worker (has its own README)
```

The category folder name is used as the category key in `/help`, so keep the emoji prefixes when adding or renaming command folders.

## Ticket transcripts (Cloudflare Worker)

By default, closing a ticket posts the transcript as an HTML file attachment. To get a "view in browser" link instead, deploy the small worker in [`cloudflare-worker/`](cloudflare-worker/). It runs on Cloudflare's free tier (no card needed) and takes about 10 minutes. Follow the step-by-step [worker tutorial](cloudflare-worker/README.md), then put the worker URL and token in the `transcriptWorker` block of `config.json`.

## Upgrading an existing install

1. Replace the code and run `npm install` (Node 18+).
2. Keep your `config.json` and MongoDB. **No data migration is needed.** Levels, tickets, giveaways, warnings, cases and playlists are read as-is.
3. `npm start`. Slash commands re-register on startup.

Servers that never had a leveling settings row get defaults on first use, and members holding more XP than their level needs are settled the next time they chat or view `/level`.

## Troubleshooting

| Problem                                 | Fix                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------ |
| `config.json not found`                 | Run `npm run setup` or copy `config.json.example` to `config.json`                         |
| `config.json is missing: ...`           | Fill in `token`, `clientId` and `MongoDBURI`                                               |
| Failed to connect to MongoDB            | Check `MongoDBURI` and that your IP is allowed in Atlas network access                     |
| `Used disallowed intents`               | Enable the three privileged intents in the Developer Portal                                |
| Music commands say music is unavailable | Add a reachable Lavalink node under `lavalink` in `config.json`                            |
| Bot cannot assign or moderate a role    | Move the **Zeltux** role above that role in Server Settings → Roles                        |
| Slash commands missing                  | Wait a minute after startup and make sure the bot was invited with `applications.commands` |

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and follow the [Code of Conduct](CODE_OF_CONDUCT.md) before opening a pull request. Ideas and suggestions are also welcome in the [support server](https://discord.gg/M7zYS7vwJW).

## Security

Found a vulnerability? Please do not open a public issue. See [SECURITY.md](SECURITY.md).

## License

Released under the [MIT License](LICENSE).
