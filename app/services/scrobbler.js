import { getApi } from '~/utils/api'
import logger from '~/utils/logger'
import { scrobble as scrobbleLastFm, updateNowPlaying } from '~/utils/lastfm'
import { recordTrackListen, reportLivePlayback } from '~/utils/accountSync'

const MIN_DURATION = 30
const MAX_THRESHOLD = 240
const HEARTBEAT_MS = 30000

let current = null
let heartbeatTimer = null

const stopHeartbeat = () => {
	if (!heartbeatTimer) return
	clearInterval(heartbeatTimer)
	heartbeatTimer = null
}

const startHeartbeat = () => {
	stopHeartbeat()
	heartbeatTimer = setInterval(() => {
		if (!current?.playingSince) return
		reportLivePlayback({
			playbackState: 'playing',
			song: current.song,
			queue: global.song?.queue,
			index: global.song?.index || 0,
			position: Math.round(playedNow() / 1000),
		}).catch(() => { })
	}, HEARTBEAT_MS)
}

const resolveSong = (id) => {
	if (global.song?.songInfo?.id === id) return global.song.songInfo
	return global.song?.queue?.find((item) => item?.id === id) || null
}

const thresholdMs = (duration) => {
	if (!duration || duration < MIN_DURATION) return null
	return Math.min(duration / 2, MAX_THRESHOLD) * 1000
}

const playedNow = () => {
	if (!current) return 0
	return current.playedMs + (current.playingSince ? Date.now() - current.playingSince : 0)
}

const submit = () => {
	if (!current || current.submitted) return
	const need = thresholdMs(current.duration)
	if (need === null || playedNow() < need) return
	current.submitted = true
	clearTimeout(current.timer)
	const { id, startedAt, info, song } = current
	getApi(global.config, 'scrobble', { id, submission: true, time: startedAt })
		.then(() => logger.info('Scrobble', `Scrobbled ${id}`))
		.catch((error) => logger.error('Scrobble', `Navidrome scrobble failed: ${error?.message || error}`))
	scrobbleLastFm(info, startedAt).catch((error) => logger.error('Scrobble', `Last.fm scrobble failed: ${error?.message || error}`))
	recordTrackListen({ song: song || { id, ...info }, playedAt: startedAt })
		.catch((error) => logger.error('AccountSync', `Listen log failed: ${error?.message || error}`))
}

const schedule = () => {
	if (!current) return
	clearTimeout(current.timer)
	const need = thresholdMs(current.duration)
	if (current.submitted || need === null || !current.playingSince) return
	current.timer = setTimeout(submit, Math.max(0, need - playedNow()) + 250)
}

const pause = () => {
	if (!current?.playingSince) return
	current.playedMs += Date.now() - current.playingSince
	current.playingSince = null
	clearTimeout(current.timer)
	stopHeartbeat()
}

export const onTrackStart = (id, duration, isPlaying = true) => {
	if (!id) return
	const info = resolveSong(id)
	if (current?.id === id && !current.submitted && playedNow() < 5000) return
	if (current) {
		pause()
		submit()
		clearTimeout(current.timer)
		stopHeartbeat()
	}
	current = {
		id,
		song: info || { id },
		info: info ? { title: info.title, artist: info.artist, album: info.album, duration: info.duration } : null,
		duration: duration || info?.duration || 0,
		startedAt: Date.now(),
		playedMs: 0,
		playingSince: isPlaying ? Date.now() : null,
		submitted: false,
		timer: null,
	}
	getApi(global.config, 'scrobble', { id, submission: false }).catch(() => { })
	if (info) updateNowPlaying(info).catch(() => { })
	reportLivePlayback({
		playbackState: isPlaying ? 'playing' : 'paused',
		song: current.song,
		queue: global.song?.queue,
		index: global.song?.index || 0,
		position: 0,
	}).catch(() => { })
	if (isPlaying) startHeartbeat()
	schedule()
}

export const onPlayingChange = (isPlaying) => {
	if (!current) return
	if (isPlaying && !current.playingSince) {
		current.playingSince = Date.now()
		schedule()
		startHeartbeat()
		reportLivePlayback({
			playbackState: 'playing',
			song: current.song,
			queue: global.song?.queue,
			index: global.song?.index || 0,
			position: Math.round(playedNow() / 1000),
		}).catch(() => { })
	} else if (!isPlaying) {
		pause()
		submit()
		reportLivePlayback({
			playbackState: 'paused',
			song: current.song,
			queue: global.song?.queue,
			index: global.song?.index || 0,
			position: Math.round(playedNow() / 1000),
		}).catch(() => { })
	}
}

export const onTrackEnd = (willRepeat = false) => {
	if (!current) return
	pause()
	submit()
	if (!willRepeat) {
		reportLivePlayback({
			playbackState: 'stopped',
			song: current.song,
			queue: global.song?.queue,
			index: global.song?.index || 0,
			position: Math.round(playedNow() / 1000),
		}).catch(() => { })
	}
	if (willRepeat) {
		const { id, duration } = current
		current = null
		onTrackStart(id, duration, true)
	}
}
