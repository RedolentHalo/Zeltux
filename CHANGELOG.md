# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project follows [Semantic Versioning](https://semver.org/).

## [1.0.0]

### Added
- Music playback through Lavalink with live-synced lyrics, filters, autoplay and saved playlists.
- Ticket system with panels, categories, claim/close/transfer/ban and transcripts.
- Moderation suite with persistent case history and timed bans.
- Leveling, leaderboard and rank cards.
- Captcha verification, trap channel, dynamic voice channels, server logs, autoroles and button roles.
- Giveaways, polls, reminders, to-do lists and embed builder.
- Minecraft skin/avatar renders, achievement generator and server-status monitoring.
- `/guide` interactive setup walkthrough and `/modules` per-server module toggles.
- Optional Cloudflare Worker (`cloudflare-worker/`) that hosts ticket transcripts in Workers KV, with a step-by-step tutorial and tests.
- Per-server settings stored in MongoDB, so a single instance can serve many guilds.

### Changed
- Image rendering moved from `canvas` to `@napi-rs/canvas` (prebuilt binaries, no native compilation).
- Event staging folders consolidated into the live events and `interactions/` router.
