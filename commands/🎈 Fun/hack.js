const { SlashCommandBuilder } = require('discord.js')

// /hack — a "hacking" terminal prank with a step-by-step animation.
// Purely cosmetic: nothing is read, stored or sent anywhere.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

module.exports = {
    data: new SlashCommandBuilder()
        .setName('hack')
        .setDescription(
            'Totally legitimately hack another member. (Prank command)'
        )
        .addUserOption((option) =>
            option
                .setName('user')
                .setDescription('The target')
                .setRequired(true)
        ),

    async execute(interaction) {
        const target = interaction.options.getUser('user') ?? interaction.user
        // BigInt: `Number(id) >> 8` truncates the 64-bit snowflake to int32 and gave negative octets.
        const id = BigInt(target.id)
        const targetIp = `${100n + (id % 100n)}.${id % 255n}.${(id >> 8n) % 255n}.${(id >> 16n) % 255n}`

        await interaction.deferReply()
        await interaction.editReply('`> initializing hack protocol...`')

        const steps = [
            '```bash\n$ ssh root@' +
                targetIp +
                '\n> establishing secure connection...```',
            '```bash\n$ nmap -sS ' + targetIp + '\n> scanning open ports...```',
            '```bash\n> found port 22 (ssh)\n> found port 443 (https)\n> found discord token cache```',
            '```bash\n$ cat ~/passwords.txt\n> exfiltrating 1,204 passwords...```',
            '```bash\n$ cat dms.db\n> exporting 8,412 DMs...```',
            '```bash\n$ rm -rf /trust\n> disabling firewall...```',
            '```bash\n> inject 47 trojans... 100%```',
            '```fix\n✔ HACK COMPLETE ✔\n' +
                `target   : ${target.username}\n` +
                'ip       : ' +
                targetIp +
                '\n' +
                'password : hunter2\n' +
                'trojans  : 47\n```',
        ]

        for (const step of steps) {
            await sleep(1100)
            await interaction.editReply(step).catch(() => {})
        }

        await sleep(1100)
        await interaction
            .editReply(
                `>> **${target.username}** has been hacked by ${interaction.user.username} 🤖\n` +
                    '*(jk — this is just a prank command; nothing actually happened.)*'
            )
            .catch(() => {})
    },
}
