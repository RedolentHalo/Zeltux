// /guide — interactive server-setup guide. One topic per module: what it does,
// which commands to run in what order, and what the bot needs to work.
// Keep the command names here in sync with the command files.
const {
    SlashCommandBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder,
    MessageFlags,
} = require('discord.js')
const { buildContainer } = require('../../utils/embeds')

const TOPICS = {
    start: {
        emoji: '🚀',
        label: 'Getting started',
        desc: 'What to do first after adding Zeltux',
        body: [
            '**1 · Put my role high enough**',
            'In *Server Settings → Roles*, drag **Zeltux** above every role I should hand out (level rewards, auto roles, button roles, verify role) or moderate.',
            '',
            '**2 · Pick your modules**',
            'Use the menu below — each topic lists the commands to run, in order.',
            '',
            "**3 · Turn off what you don't need**",
            '`/modules module` disables a whole module (e.g. music), `/modules command` a single command, `/modules list` shows everything.',
            '',
            '**4 · Check your setup anytime**',
            "`/botconfig` shows this server's configuration.",
            '',
            '-# Tip: restrict any command to roles/channels in *Server Settings → Integrations → Zeltux*.',
        ],
    },
    leveling: {
        emoji: '📈',
        label: 'Leveling & XP',
        desc: 'XP for chatting, rank cards, role rewards',
        body: [
            'Members earn XP for chatting. Leveling is **on by default**.',
            '',
            '`/leveladmin setlevelupchannel` — where level-up cards are posted (default: same channel)',
            '`/leveladmin addlevelrole` — give a role at a level · `/leveladmin listlevelroles` to review',
            '`/leveladmin setxprate` — XP multiplier (0.1× – 10×)',
            '`/leveladmin antispam` — cooldown, min length, hourly cap, duplicate blocking',
            '`/leveladmin setlevel` · `addlevel` · `removelevel` — adjust a member (reward roles re-sync)',
            '`/leveladmin toggle` — pause or resume XP',
            '',
            'Members use `/level` for their rank card and `/leaderboard` for the top 10.',
            '-# Reward roles must be below my role.',
        ],
    },
    welcome: {
        emoji: '👋',
        label: 'Welcome & auto roles',
        desc: 'Welcome cards and roles for new members',
        body: [
            '`/welcome setchannel` — where welcome cards go',
            '`/welcome description` — the message. Placeholders: `{member}` `{server}` `{membercount}` `{accountage}` `{joindate}` `{serverage}` `{userid}` `{serverid}`',
            '`/welcome toggle` — turn it on · `/welcome test` — preview it',
            '',
            '`/autorole add` — roles everyone gets on join · `/autorole view` to review',
            '-# Auto roles work even when the welcome card is off.',
        ],
    },
    verify: {
        emoji: '🛡️',
        label: 'Verification & anti-raid',
        desc: 'Captcha gate, bot trap',
        body: [
            '**Captcha verification**',
            '`/verify setup` — pick the verify channel and the role members get after solving the captcha',
            '`/verify panel` — post the Verify button · `/verify status` — check it',
            '-# With the gate on, unverified members only see the verify channel.',
            '',
            '**Bot trap**',
            '`/trap setup` — a "do not type here" channel that kicks, bans or mutes anyone who posts (catches spam bots)',
            '`/trap stats` — see how many it caught',
        ],
    },
    moderation: {
        emoji: '🔨',
        label: 'Moderation',
        desc: 'Warnings, timeouts, bans, case history',
        body: [
            '`/warn add` · `/warnings` — warning history per member',
            '`/timeout` · `/untimeout` — mute for a while (e.g. `10m`, `2h`, `1d`)',
            '`/kick` · `/ban` · `/unban` — ban supports a temporary duration',
            '`/history` · `/case view` — every action is logged as a numbered case',
            '`/clear` — bulk delete · `/slowmode` — slow a channel down',
            '`/lock` · `/unlock` — stop or allow chatting · `/nuke` — recreate a channel',
            '`/addrole` · `/removerole` · `/nick` — quick member edits',
            '',
            '-# Each command only shows for members with the matching Discord permission, and I never act on anyone above you or me.',
        ],
    },
    logs: {
        emoji: '📜',
        label: 'Server logs',
        desc: 'Edits, deletes, joins, roles, voice…',
        body: [
            '**1.** Create a private staff channel, e.g. `#mod-logs`.',
            '**2.** `/serverlogs setchannel` — send logs there.',
            '**3.** `/serverlogs toggle` — enable categories (messages, members, channels, roles, voice, threads, boosts…).',
            "**4.** `/serverlogs status` — see what's on · `/serverlogs reset` — start over.",
        ],
    },
    tickets: {
        emoji: '🎫',
        label: 'Tickets',
        desc: 'Private support channels',
        body: [
            '**1.** Create a channel category (e.g. *Tickets*) and a staff-only log channel.',
            '**2.** `/ticketsetup` — support role, ticket category, log channel, per-user limit.',
            '**3.** `/ticketcategory add` — topics like *Support* or *Reports* · `edit` / `remove` / `list`.',
            '**4.** `/createpanel` — post the panel members click to open a ticket.',
            '',
            'In a ticket, staff use `/ticket close` · `transfer` · `add` · `remove`, and `/ticket ban` to block abusers. Transcripts go to the log channel.',
        ],
    },
    community: {
        emoji: '🎉',
        label: 'Community tools',
        desc: 'Giveaways, role buttons, polls, voice rooms, stats',
        body: [
            '`/giveaway start` — e.g. duration `1d12h` · `end` · `reroll` · `cancel` · `list`',
            '`/buttonrole create` → `addbutton` → `send` — self-assignable role buttons',
            '`/poll` — native Discord poll · `/embedbuilder` — post a custom message',
            '`/voice setup` — join-to-create voice rooms; owners manage them with `/voice`',
            '`/serverstats setup` — live member/online counters',
            '`/worldwar` · `/guessnumber` — community mini-games',
        ],
    },
    music: {
        emoji: '🎵',
        label: 'Music',
        desc: 'Play music in voice channels',
        body: [
            'Join a voice channel, then `/play <song or link>`.',
            'Use the buttons under *Now Playing*, or `/controls`, `/queue`, `/loop`, `/filters`, `/autoplay`, `/lyrics`, `/search`.',
            'Save favourites with `/playlist`.',
            '',
            '`/musicsettings djrole` — DJs skip without voting · `volume` — default volume · `voting` — vote-skip rules',
            '-# Only people in my voice channel can control playback. Music needs a Lavalink server set up by the bot owner.',
        ],
    },
    minecraft: {
        emoji: '🟩',
        label: 'Minecraft',
        desc: 'Live server status and skins',
        body: [
            '`/addserverstatus` — a live status card for your Java/Bedrock server that refreshes itself',
            '`/listserverstatus` · `/removeserverstatus` — manage them',
            '`/serverstatus` — one-off check of any server',
            '`/skin` · `/headavatar` · `/bodyavatar` · `/fullbody` · `/playerhead` · `/achievement` — player fun',
        ],
    },
}

function topicView(key, guild) {
    const t = TOPICS[key] ?? TOPICS.start
    const { containers } = buildContainer({
        color: 'brand',
        title: `${t.emoji} ${t.label}`,
        description: t.body.join('\n'),
        footerText: `${guild?.name ? `${guild.name} · ` : ''}Zeltux setup guide · /help lists every command`,
    })
    const menu = new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
            .setCustomId('guide:topic')
            .setPlaceholder('Choose a topic')
            .addOptions(
                Object.entries(TOPICS).map(([value, topic]) => ({
                    value,
                    label: topic.label,
                    description: topic.desc,
                    emoji: topic.emoji,
                    default: value === key,
                }))
            )
    )
    return {
        components: [...containers, menu],
        flags: MessageFlags.IsComponentsV2 | MessageFlags.Ephemeral,
    }
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName('guide')
        .setDescription(
            'Step-by-step guide to setting up Zeltux in this server'
        )
        .addStringOption((o) =>
            o
                .setName('topic')
                .setDescription('Jump straight to a topic')
                .addChoices(
                    ...Object.entries(TOPICS).map(([value, t]) => ({
                        name: t.label,
                        value,
                    }))
                )
        ),
    TOPICS,
    topicView,

    async execute(interaction) {
        const first = interaction.options.getString('topic') ?? 'start'
        const response = await interaction.reply({
            ...topicView(first, interaction.guild),
            withResponse: true,
        })
        const message = response.resource?.message
        if (!message) return

        let current = first
        const collector = message.createMessageComponentCollector({
            idle: 10 * 60_000,
        })
        collector.on('collect', (i) => {
            current = i.values[0]
            // eslint-disable-next-line no-unused-vars
            const { flags, ...rest } = topicView(current, interaction.guild)
            i.update({ ...rest, flags: MessageFlags.IsComponentsV2 }).catch(
                () => {}
            )
        })
        collector.on('end', () => {
            // Drop the menu, keep the topic they were reading.
            const { components } = topicView(current, interaction.guild)
            interaction
                .editReply({
                    components: components.slice(0, -1),
                    flags: MessageFlags.IsComponentsV2,
                })
                .catch(() => {})
        })
    },
}
