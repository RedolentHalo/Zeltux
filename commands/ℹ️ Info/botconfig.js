// commands/ℹ️ Info/botconfig.js
// Unified "one place to see everything this server has configured" view.
//
// Consolidation note: this used to overlap with /guildsettings (leveling +
// welcome settings in a different visual style) and /botstatus and /botinfo
// duplicated each other's system stats. Those commands were merged away:
//   - /guildsettings -> folded into this command (Leveling + Welcome sections)
//   - /botstatus     -> folded into /botinfo (live status row on the card)

const {
    SlashCommandBuilder,
    PermissionFlagsBits,
    ContainerBuilder,
    TextDisplayBuilder,
    SeparatorBuilder,
    SectionBuilder,
    ThumbnailBuilder,
    MessageFlags,
    InteractionContextType,
} = require('discord.js')

// Note: config.json is deliberately NOT read here — this view must never be
// able to surface the token, Mongo URI or API keys.
const { getSettings } = require('../../utils/guildSettings')
const LevelSettings = require('../../models/Level').GuildSettings
const Welcome = require('../../models/welcome')
const ServerLog = require('../../models/serverlogs')
const TicketSettings = require('../../models/TicketSettings')
const TicketCategory = require('../../models/TicketCategory')

const channelMention = (id) => (id ? `<#${id}>` : '`Not set`')
const roleMention = (id) => (id ? `<@&${id}>` : '`Not set`')
const boolPill = (value) =>
    value !== false && value != null ? '🟢 Enabled' : '🔴 Disabled'

module.exports = {
    data: new SlashCommandBuilder()
        .setName('botconfig')
        .setDescription('View the complete bot configuration for this server')
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .setContexts(InteractionContextType.Guild),

    async execute(interaction) {
        if (
            !interaction.inCachedGuild() ||
            !interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)
        ) {
            return interaction
                .reply({
                    content:
                        'You need the `Manage Server` permission to view the bot configuration.',
                    ephemeral: true,
                })
                .catch(() => {})
        }

        const [s, leveling, welcome, serverLog, ticketSettings] =
            await Promise.all([
                getSettings(interaction.guildId),
                LevelSettings.findOne({ guildId: interaction.guildId })
                    .lean()
                    .catch(() => null),
                Welcome.findOne({ serverId: interaction.guildId })
                    .lean()
                    .catch(() => null),
                ServerLog.findOne({ guildId: interaction.guildId })
                    .lean()
                    .catch(() => null),
                TicketSettings.findOne({ guildId: interaction.guildId })
                    .lean()
                    .catch(() => null),
            ])

        const enabledLogCategories = serverLog?.categories
            ? Object.entries(serverLog.categories)
                  .filter(([, enabled]) => enabled)
                  .map(([key]) => key)
            : []
        const categoryId = ticketSettings?.categoryId
        const [ticketCategoryInfo, ticketCategories] = await Promise.all([
            categoryId
                ? interaction.guild.channels.fetch(categoryId).catch(() => null)
                : null,
            TicketCategory.countDocuments({
                guildId: interaction.guildId,
            }).catch(() => 0),
        ])

        const container = new ContainerBuilder()
            .setAccentColor(0x5865f2)

            // Header
            .addSectionComponents(
                new SectionBuilder()
                    .addTextDisplayComponents(
                        new TextDisplayBuilder().setContent(
                            `# ⚙️ Server Configuration\n` +
                                `The complete, single overview of every bot feature configured for **${interaction.guild.name}**. Configure features with the dedicated admin commands (welcome, autorole, verify, tickets, serverlogs…).`
                        )
                    )
                    .setThumbnailAccessory(
                        new ThumbnailBuilder().setURL(
                            interaction.guild.iconURL({ size: 256 }) ||
                                interaction.client.user.displayAvatarURL()
                        )
                    )
            )

            .addSeparatorComponents(
                new SeparatorBuilder().setSpacing(2).setDivider(true)
            )

            // Leveling (from the retired /guildsettings command)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 📈 Leveling\n` +
                        `${boolPill(leveling?.levelingEnabled)}\n\n` +
                        `**XP Rate**\n\`${leveling?.xpRate ?? 1}\`\n\n` +
                        `**Level Up Channel**\n${channelMention(leveling?.levelUpChannelId)}`
                )
            )

            .addSeparatorComponents(
                new SeparatorBuilder().setSpacing(2).setDivider(true)
            )

            // Welcome (from the retired /guildsettings command)
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 👋 Welcome System\n` +
                        `${boolPill(welcome?.enabled)}\n\n` +
                        `**Welcome Channel**\n${channelMention(welcome?.channelId)}`
                )
            )

            .addSeparatorComponents(
                new SeparatorBuilder().setSpacing(2).setDivider(true)
            )

            // Verification
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 🛡️ Verification System\n` +
                        `**Verification Channel**\n${channelMention(s.verify?.channelId)}\n\n` +
                        `**Verified Role**\n${roleMention(s.verify?.roleId)}\n\n` +
                        `**Role Name**\n${s.verify?.roleName ?? 'Verified'}`
                )
            )

            .addSeparatorComponents(
                new SeparatorBuilder().setSpacing(2).setDivider(true)
            )

            // Trap
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 🚫 Do-Not-Type Trap\n` +
                        `**Trap Channel**\n${channelMention(s.trap?.channelId)}\n\n` +
                        `**Trap Action**\n\`${s.trap?.action ?? 'kick'}\`\n\n` +
                        `**Purge Window**\n\`${s.trap?.purgeMinutes ?? 30} minutes\``
                )
            )

            .addSeparatorComponents(
                new SeparatorBuilder().setSpacing(2).setDivider(true)
            )

            // Dynamic Voice
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 🔊 Dynamic Voice\n` +
                        `**Lobby Channel**\n${channelMention(s.voice?.lobbyChannelId)}`
                )
            )

            .addSeparatorComponents(
                new SeparatorBuilder().setSpacing(2).setDivider(true)
            )

            // Tickets
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 🎫 Tickets\n` +
                        `${boolPill(ticketSettings?.enabled)}\n\n` +
                        `**Ticket Category**\n${ticketCategoryInfo ? `<#${categoryId}>` : channelMention(categoryId)}\n\n` +
                        `**Categories Defined**\n\`${ticketCategories}\`\n\n` +
                        `**Ticket Limit / User**\n\`${ticketSettings?.ticketLimit ?? 3}\`\n\n` +
                        `**Reason Required**\n${ticketSettings?.requireReason ? '🟢 Enabled' : '🔴 Disabled'}\n\n` +
                        `**Ticket Log Channel**\n${channelMention(ticketSettings?.logChannelId)}`
                )
            )

            .addSeparatorComponents(
                new SeparatorBuilder().setSpacing(2).setDivider(true)
            )

            // Server statistics
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 📊 Server Statistics\n` +
                        `**Stats Text Channel**\n${channelMention(s.serverStats?.textChannelId)}\n\n` +
                        `**Stats Voice Channel**\n${channelMention(s.serverStats?.voiceChannelId)}`
                )
            )

            .addSeparatorComponents(
                new SeparatorBuilder().setSpacing(2).setDivider(true)
            )

            // Server logs (per-guild) — clearly distinct from the bot-owner log below
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `## 📜 Server Logs\n` +
                        `**Server Log Channel**\n${channelMention(serverLog?.logChannel)}\n\n` +
                        `**Enabled Log Categories**\n${
                            enabledLogCategories.length
                                ? enabledLogCategories
                                      .map((key) => `\`${key}\``)
                                      .join(' ')
                                : '`None — configure with /serverlogs`'
                        }\n\n`
                )
            )

            .addSeparatorComponents(
                new SeparatorBuilder().setSpacing(1).setDivider(false)
            )

            // Footer
            .addTextDisplayComponents(
                new TextDisplayBuilder().setContent(
                    `-# Server-specific configuration\n` +
                        `-# ${interaction.client.user.username} • ${new Date().getFullYear()}`
                )
            )

        return interaction.reply({
            components: [container],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] },
        })
    },
}
