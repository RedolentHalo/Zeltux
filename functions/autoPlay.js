// functions/autoPlay.js
// When the queue is empty and autoplay is enabled, searches YouTube for related
// tracks and adds them. Each track gets userData.requester set so the trackStart
// embed can display "Autoplay" as the requester.

async function autoPlayFunction(player, lastPlayedTrack) {
    if (!player.get('autoplay')) return
    if (!lastPlayedTrack) {
        return console.log(
            "Autoplay doesn't have a lastPlayedTrack to reference."
        )
    }

    if (
        lastPlayedTrack.info?.sourceName === 'youtube' ||
        lastPlayedTrack.info.sourceName === 'youtubemusic'
    ) {
        try {
            const res = await player.search(
                {
                    query: `https://www.youtube.com/watch?v=${lastPlayedTrack.info.identifier}&list=RD${lastPlayedTrack.info.identifier}`,
                    source: 'youtube',
                },
                lastPlayedTrack.requester
            )

            const related = (res?.tracks ?? []).filter(
                (track) =>
                    track.info.identifier !== lastPlayedTrack.info.identifier
            )

            if (related.length) {
                const tracksToAdd = related.slice(0, 5).map((track) => {
                    // Mark as autoplay track + set userData so the trackStart embed can show it
                    track.pluginInfo = track.pluginInfo ?? {}
                    track.pluginInfo.clientData = {
                        ...(track.pluginInfo.clientData || {}),
                        fromAutoplay: true,
                    }
                    track.userData = {
                        requester:
                            lastPlayedTrack.requester ??
                            lastPlayedTrack.userData?.requester ??
                            null,
                    }
                    return track
                })
                await player.queue.add(tracksToAdd)
            }
        } catch (error) {
            console.warn('Error fetching YouTube autoplay track:', error)
        }
        return
    }
}

module.exports = { autoPlayFunction }
