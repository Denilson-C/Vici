import { Platform } from 'react-native'
import { normalizeServerUrl } from '~/utils/url'

const TIMEOUT = 30000
const DOWNLOAD_TIMEOUT = 120000

export const isDowntifyReady = (downtify) => Boolean(downtify?.url && downtify?.token)

export const normalizeDowntifyUrl = normalizeServerUrl

export const parseDowntifyPairLink = (link) => {
	const raw = String(link || '').trim()
	const query = raw.split('?')[1]
	if (!query) return null
	const params = {}
	query.split('&').forEach((part) => {
		const [key, value = ''] = part.split('=')
		try {
			params[key] = decodeURIComponent(value)
		} catch {
			params[key] = value
		}
	})
	const url = normalizeDowntifyUrl(params.url)
	const code = (params.code || '').trim()
	const sid = (params.sid || '').trim()
	return url && code ? { url, code, sid } : null
}

const failure = (code, message, status = 0) => Object.assign(new Error(message), { code, status })

const request = async (baseUrl, path, { token = '', method = 'GET', body = null, timeout = TIMEOUT } = {}) => {
	const cleanUrl = normalizeDowntifyUrl(baseUrl)
	if (!cleanUrl) throw failure('network', 'Server URL is required')
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), timeout)
	let response = null
	try {
		response = await fetch(`${cleanUrl}${path}`, {
			method,
			headers: {
				...(token ? { Authorization: `Bearer ${token}` } : {}),
				...(body !== null ? { 'Content-Type': 'application/json' } : {}),
			},
			body: body !== null ? JSON.stringify(body) : undefined,
			signal: controller.signal,
		})
	} catch (error) {
		throw failure('network', error?.message || 'Network error')
	} finally {
		clearTimeout(timer)
	}
	const json = await response.json().catch(() => null)
	if (response.status === 401) throw failure('auth', json?.detail || 'Invalid credentials or revoked token', 401)
	if (response.status === 403) throw failure('forbidden', json?.detail || 'Permission denied', 403)
	if (response.status === 404) throw failure('outdated', json?.detail || 'Endpoint not found', 404)
	if (response.status === 409) throw failure('conflict', json?.detail || 'Accounts are disabled on this server', 409)
	if (response.status === 429) throw failure('locked', json?.detail || 'Too many attempts', 429)
	if (!response.ok) throw failure('server', json?.detail || json?.error || `HTTP ${response.status}`, response.status)
	return json
}

export const downtifyServerInfo = async (url) => {
	const info = await request(url, '/api/server/info')
	if (info?.product !== 'Downtify') {
		throw failure('outdated', 'This server is not Downtify')
	}
	return info
}

const buildAuthPayload = (downtify, data) => ({
	url: normalizeDowntifyUrl(downtify.url),
	token: data.token,
	username: data.user?.username || '',
	role: data.user?.role || 'user',
	deviceId: data.device?.id || '',
	deviceName: data.device?.name || '',
	serverId: data.server?.server_id || '',
	serverName: data.server?.name || '',
})

export const downtifyLogin = async (url, { username, password, deviceName, platform = Platform.OS }) => {
	const cleanUrl = normalizeDowntifyUrl(url)
	const info = await downtifyServerInfo(cleanUrl)
	const data = await request(cleanUrl, '/api/auth/token', {
		method: 'POST',
		body: {
			username: String(username || '').trim(),
			password: String(password || ''),
			device_name: String(deviceName || 'Vici').trim().slice(0, 64),
			platform: String(platform || 'web'),
		},
	})
	return buildAuthPayload({ url: cleanUrl }, {
		...data,
		server: data.server || { server_id: info.server_id, name: info.name },
	})
}

export const downtifyPair = async (url, { code, deviceName, platform = Platform.OS }) => {
	const cleanUrl = normalizeDowntifyUrl(url)
	const info = await downtifyServerInfo(cleanUrl)
	const data = await request(cleanUrl, '/api/auth/pair', {
		method: 'POST',
		body: {
			code: String(code || '').trim(),
			device_name: String(deviceName || 'Vici').trim().slice(0, 64),
			platform: String(platform || 'web'),
		},
	})
	return buildAuthPayload({ url: cleanUrl }, {
		...data,
		server: data.server || { server_id: info.server_id, name: info.name },
	})
}

export const downtifyStatus = (downtify) => request(downtify.url, '/api/auth/status', { token: downtify.token })

export const downtifyMe = (downtify) => request(downtify.url, '/api/me', { token: downtify.token })

export const downtifySearch = async (downtify, query) => {
	const q = encodeURIComponent(String(query || '').trim())
	const [songs, albums] = await Promise.all([
		request(downtify.url, `/api/songs/search?query=${q}`, { token: downtify.token }),
		request(downtify.url, `/api/albums/search?query=${q}&limit=15`, { token: downtify.token }).catch(() => []),
	])
	return {
		songs: Array.isArray(songs) ? songs : [],
		albums: Array.isArray(albums) ? albums : [],
	}
}

export const downtifyQueue = async (downtify) => {
	const rows = await request(downtify.url, '/api/queue', { token: downtify.token })
	return Array.isArray(rows) ? rows : []
}

export const downtifyDownloadSong = (downtify, song) => {
	const targetUrl = encodeURIComponent(song.url)
	return request(downtify.url, `/api/download/url?url=${targetUrl}`, {
		token: downtify.token,
		method: 'POST',
		timeout: DOWNLOAD_TIMEOUT,
		body: {
			name: song.name,
			artists: song.artists || [],
			album_name: song.album_name || '',
			duration: song.duration || 0,
			cover_url: song.cover_url || '',
			year: song.year || '',
			skip_if_in_library: true,
		},
	})
}

export const downtifyDownloadAlbum = (downtify, album) => {
	const targetUrl = encodeURIComponent(album.url)
	return request(downtify.url, `/api/download/album?url=${targetUrl}&wait=false&skip_if_in_library=true`, {
		token: downtify.token,
		method: 'POST',
		timeout: DOWNLOAD_TIMEOUT,
	})
}

export const downtifyReportPlayback = (downtify, { player, state, track, position = 0 }) => {
	if (!isDowntifyReady(downtify)) return Promise.resolve(null)
	return request(downtify.url, '/api/activity/playback', {
		token: downtify.token,
		method: 'POST',
		timeout: 8000,
		body: {
			player: String(player || 'vici').slice(0, 64),
			state,
			track: track || {},
			position: Number(position) || 0,
		},
	})
}

export const downtifyRecordListen = (downtify, { artist = '', trackId = '', playId = '', playedAt = '' }) => {
	if (!isDowntifyReady(downtify)) return Promise.resolve(null)
	return request(downtify.url, '/api/discover/listens', {
		token: downtify.token,
		method: 'POST',
		timeout: 10000,
		body: {
			...(artist ? { artist } : {}),
			...(trackId ? { track_id: trackId } : {}),
			...(playId ? { play_id: playId } : {}),
			...(playedAt ? { played_at: playedAt } : {}),
		},
	})
}
