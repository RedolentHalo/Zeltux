module.exports = {
    name: 'playerDestroy',
    // Destroy doesn't emit trackEnd/queueEnd: release the now-playing controls
    // and the inactivity timer here so nothing outlives the player.
    async execute(client, player) {
        clearTimeout(player.inactivityTimeout)
        player.inactivityTimeout = null
        player.collector?.stop('destroyed')
    },
}
