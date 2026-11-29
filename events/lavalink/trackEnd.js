module.exports = {
    name: 'trackEnd',
    async execute(client, player) {
        // Ends the now-playing controls (clears its timers, deletes the message).
        player.collector?.stop()
    },
}
