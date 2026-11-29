const {
    Events,
    PermissionFlagsBits,
    ChannelType,
    MessageFlags,
} = require('discord.js')
const { logsChannelId } = require('../../config.json')
const { buildContainer } = require('../../utils/embeds')

module.exports = {
    name: Events.GuildCreate,
    async execute(guild) {
        // Independent: a missing log channel must not stop the onboarding message.
        await Promise.allSettled([sendOnboarding(guild), logJoin(guild)])
    },
}

/** "Start here" message so new server admins know what to do. */
async function sendOnboarding(guild) {
    const me = guild.members.me
    const canPost = (c) =>
        c &&
        (c.type === ChannelType.GuildText ||
            c.type === ChannelType.GuildAnnouncement) &&
        c
            .permissionsFor(me)
            ?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
            ])
    const channel =
        [guild.systemChannel, guild.publicUpdatesChannel].find(canPost) ??
        [...guild.channels.cache.values()]
            .sort((a, b) => a.rawPosition - b.rawPosition)
            .find(canPost)
    if (!channel) return

    const { containers } = buildContainer({
        color: 'brand',
        title: '👋 Thanks for adding Zeltux!',
        thumbnailUrl: guild.client.user.displayAvatarURL({ size: 128 }),
        description: [
            'Leveling, moderation, tickets, logs, verification, giveaways, music and mini-games — all in one bot.',
            '',
            '**Quick start**',
            '**1.** Drag my role **above** any role I should hand out or moderate.',
            '**2.** Run **`/guide`** — a step-by-step setup for every module.',
            "**3.** Disable anything you don't want with **`/modules`**.",
            '',
            '-# Leveling is already on. Everything else stays off until you set it up. `/help` lists every command.',
        ].join('\n'),
    })
    await channel.send({
        components: containers,
        flags: MessageFlags.IsComponentsV2,
    })
}

/** Bot-owner log of new servers (optional: logsChannelId in config.json). */
async function logJoin(guild) {
    if (!logsChannelId) return
    const logChannel = await guild.client.channels
        .fetch(logsChannelId)
        .catch(() => null)
    if (!logChannel?.isTextBased?.()) return

    const owner = await guild.fetchOwner().catch(() => null)
    const created = Math.floor(guild.createdTimestamp / 1000)
    const { containers } = buildContainer({
        color: 'success',
        title: '📥 Joined a server',
        description: `**${guild.name}**`,
        thumbnailUrl: guild.iconURL({ size: 128 }) ?? undefined,
        fields: [
            {
                name: 'Members',
                value: `**${guild.memberCount}**`,
                inline: true,
            },
            {
                name: 'Owner',
                value: owner ? `<@${owner.id}> (\`${owner.id}\`)` : 'unknown',
                inline: true,
            },
            { name: 'Created', value: `<t:${created}:R>`, inline: true },
        ],
        footerText: `Guild ID: ${guild.id} · now in ${guild.client.guilds.cache.size} servers`,
    })
    await logChannel
        .send({
            components: containers,
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] },
        })
        .catch((err) =>
            console.error('[guildCreate] could not send join log:', err.message)
        )
}
