# Security Policy

## Supported versions

Only the latest release on the `main` branch receives security fixes.

## Reporting a vulnerability

Please **do not** open a public issue for security problems.

Report privately using GitHub's [private vulnerability reporting](https://github.com/RedolentHalo/Zeltux/security/advisories/new), or message the maintainer through the [support server](https://discord.gg/M7zYS7vwJW) and ask for a private channel.

Please include a description of the issue, steps to reproduce, and the potential impact. You can expect an initial response within a few days.

## Protecting your deployment

- Keep `config.json` out of version control and restrict its file permissions.
- If your bot token, MongoDB URI or Lavalink password is ever exposed, **regenerate it immediately** (Developer Portal → Bot → Reset Token; rotate the database user and Lavalink password too).
- Use a dedicated MongoDB user with access only to the Zeltux database, and restrict network access to your server's IP where possible.
- Only grant the bot the permissions the modules you enable actually need.
