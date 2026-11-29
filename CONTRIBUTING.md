# Contributing to Zeltux

Thanks for your interest in improving Zeltux! This guide explains how to get a development copy running and how to submit changes.

## Getting started

1. Fork the repository and clone your fork.
2. Install dependencies with `npm install` (Node.js 18+).
3. Create a `config.json` with `npm run setup`. Use a **separate test bot and database**, never production credentials.
4. Start the bot with `npm start`.

## Making changes

1. Create a branch from `main`: `git checkout -b feat/short-description`.
2. Keep changes focused; one feature or fix per pull request.
3. Format your code with Prettier (`npx prettier --write <files>`); the repo's `.prettierrc` is the source of truth (4 spaces, no semicolons, single quotes).
4. Test your change in a real server.
5. Add an entry to [CHANGELOG.md](CHANGELOG.md) under an `Unreleased` heading when the change is user-visible.

### Adding a command

- Commands live in `commands/<category>/<name>.js` and export `{ data, execute }`, where `data` is a `SlashCommandBuilder`.
- Category folders keep their emoji prefix, because the folder name is the category key used by `/help`.
- Buttons, modals and select menus belong in `interactions/` and are routed through `utils/interactionRouter.js`.
- Per-server settings go in MongoDB via a model in `models/`, **not** in `config.json`.
- Respect `/modules` and the access helpers in `utils/commandAccess.js` so server admins can control the command.

## Commit messages

Short, imperative summaries, optionally prefixed (`feat:`, `fix:`, `docs:`, `refactor:`, `chore:`):

```
fix: stop timed bans from firing twice after a restart
```

## Pull requests

- Describe what changed and why, and link any related issue.
- Include screenshots for visual changes (embeds, canvas images).
- Make sure CI passes.

## Never commit secrets

`config.json`, `.env` and anything containing tokens, passwords or connection strings must stay out of the repository. If you accidentally commit a secret, **rotate it immediately**; removing it in a later commit is not enough.

## Code of Conduct

By participating you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
