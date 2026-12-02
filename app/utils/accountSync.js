import AsyncStorage from '@react-native-async-storage/async-storage'
import { Dimensions, Platform } from 'react-native'

import logger from '~/utils/logger'
import { normalizeServerUrl } from '~/utils/url'
import { downtifyRecordListen, downtifyReportPlayback, isDowntifyReady } from '~/utils/downtify'

const KEY_DEVICE = 'vici.device'
const KEY_ACCOUNT = 'vici.account'
const KEY_HISTORY = 'vici.listening.history'
const KEY_PENDING = 'vici.listening.pending'
const KEY_REMOTE_PLAYBACK = 'vici.remote.playback'
const KEY_DEVICES_CACHE = 'vici.account.devices'
const MAX_LOCAL_HISTORY = 1000
const MAX_PENDING = 500
const SYNC_TIMEOUT = 12000

const listeners = new Set()

let state = {
	loaded: false,
	device: null,
	account: null,
	history: [],
	pending: [],
	devices: [],
	remotePlayback: null,
	lastSyncAt: null,
	lastSyncError: null,
	syncing: false,
}

let loadPromise = null

const emit = () => {
	const snapshot = getSyncSnapshot()
	listeners.forEach((fn) => {
		try {
			fn(snapshot)
		} catch { }
	})
}

export const subscribeSync = (fn) => {
	listeners.add(fn)
	return () => listeners.delete(fn)
}

export const detectDeviceType = () => {
	if (Platform.OS === 'web') return 'pc'
	const { width, height } = Dimensions.get('window')
	return Math.min(width, height) >= 600 ? 'tablet' : 'phone'
}

export const defaultDeviceName = (deviceType = detectDeviceType()) => {
	if (deviceType === 'pc') return 'PC'
	if (deviceType === 'tablet') return 'Tablet'
	return 'Celular'
}

export const deviceTypeIcon = (deviceType) => {
	if (deviceType === 'pc') return 'desktop'
	if (deviceType === 'tablet') return 'tablet'
	return 'mobile'
}

const randomId = (prefix = 'dev') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`

export const getSyncSnapshot = () => ({
	loaded: state.loaded,
	device: state.device,
	account: state.account,
	history: state.history,
	pendingCount: state.pending.length,
	devices: state.devices,
	remotePlayback: state.remotePlayback,
	lastSyncAt: state.lastSyncAt,
	lastSyncError: state.lastSyncError,
	syncing: state.syncing,
})

const parseJson = (raw, fallback) => {
	if (!raw) return fallback
	try {
		return JSON.parse(raw)
	} catch {
		return fallback
	}
}

const mergeHistory = (existing, incoming) => {
	const map = new Map()
	;[...existing, ...incoming].forEach((item) => {
		if (!item?.playId) return
		const prev = map.get(item.playId)
		if (!prev || (item.syncedAt && !prev.syncedAt)) {
			map.set(item.playId, { ...prev, ...item })
		}
	})
	return Array.from(map.values())
		.sort((a, b) => new Date(b.playedAt).getTime() - new Date(a.playedAt).getTime())
		.slice(0, MAX_LOCAL_HISTORY)
}

export const loadAccountSync = async () => {
	if (state.loaded) return getSyncSnapshot()
	if (loadPromise) return loadPromise
	loadPromise = (async () => {
		const [rawDevice, rawAccount, rawHistory, rawPending, rawRemote, rawDevices] = await Promise.all([
			AsyncStorage.getItem(KEY_DEVICE).catch(() => null),
			AsyncStorage.getItem(KEY_ACCOUNT).catch(() => null),
			AsyncStorage.getItem(KEY_HISTORY).catch(() => null),
			AsyncStorage.getItem(KEY_PENDING).catch(() => null),
			AsyncStorage.getItem(KEY_REMOTE_PLAYBACK).catch(() => null),
			AsyncStorage.getItem(KEY_DEVICES_CACHE).catch(() => null),
		])
		let device = parseJson(rawDevice, null)
		if (!device?.id) {
			const type = detectDeviceType()
			device = {
				id: randomId('dev'),
				type,
				name: defaultDeviceName(type),
			}
			AsyncStorage.setItem(KEY_DEVICE, JSON.stringify(device)).catch(() => { })
		}
		state.device = device
		state.account = parseJson(rawAccount, null)
		state.history = mergeHistory([], parseJson(rawHistory, []))
		state.pending = parseJson(rawPending, [])
		state.remotePlayback = parseJson(rawRemote, null)
		state.devices = parseJson(rawDevices, [])
		state.loaded = true
		global.accountSync = state.account
		global.viciDevice = state.device
		emit()
		return getSyncSnapshot()
	})()
	try {
		return await loadPromise
	} finally {
		loadPromise = null
	}
}

export const setDeviceInfo = async ({ name, type }) => {
	await loadAccountSync()
	const nextType = ['pc', 'phone', 'tablet'].includes(type) ? type : state.device.type
	const nextName = String(name || '').trim() || defaultDeviceName(nextType)
	state.device = {
		...state.device,
		type: nextType,
		name: nextName.slice(0, 48),
	}
	global.viciDevice = state.device
	await AsyncStorage.setItem(KEY_DEVICE, JSON.stringify(state.device)).catch(() => { })
	emit()
	return state.device
}

export const isSyncAccountReady = (account = state.account) => Boolean(account?.url && account?.token)

const syncRequest = async (baseUrl, path, { token = '', method = 'GET', body = null } = {}) => {
	const url = normalizeServerUrl(baseUrl)
	if (!url) throw new Error('Sync server URL is required')
	const controller = new AbortController()
	const timer = setTimeout(() => controller.abort(), SYNC_TIMEOUT)
	let res = null
	try {
		res = await fetch(`${url}${path}`, {
			method,
			headers: {
				...(token ? { Authorization: `Bearer ${token}` } : {}),
				...(body !== null ? { 'Content-Type': 'application/json' } : {}),
			},
			body: body !== null ? JSON.stringify(body) : undefined,
			signal: controller.signal,
		})
	} finally {
		clearTimeout(timer)
	}
	const json = await res.json().catch(() => null)
	if (!res.ok) {
		const error = new Error(json?.error || json?.detail || `HTTP ${res.status}`)
		error.status = res.status
		throw error
	}
	return json
}

const saveAccount = async (account) => {
	state.account = account
	global.accountSync = account
	if (account) await AsyncStorage.setItem(KEY_ACCOUNT, JSON.stringify(account)).catch(() => { })
	else await AsyncStorage.removeItem(KEY_ACCOUNT).catch(() => { })
	emit()
}

export const syncServerAuth = async ({ url, username, password, mode = 'login' }) => {
	await loadAccountSync()
	const cleanUrl = normalizeServerUrl(url)
	const endpoint = mode === 'register' ? '/api/auth/register' : '/api/auth/login'
	const data = await syncRequest(cleanUrl, endpoint, {
		method: 'POST',
		body: {
			username: String(username || '').trim(),
			password: String(password || ''),
			device: state.device,
		},
	})
	const account = {
		url: cleanUrl,
		token: data.token,
		username: data.user?.username || String(username || '').trim(),
		userId: data.user?.id || '',
	}
	await saveAccount(account)
	await syncHistoryNow().catch(() => { })
	return account
}

export const disconnectSyncAccount = async () => {
	await loadAccountSync()
	state.devices = []
	state.remotePlayback = null
	state.lastSyncError = null
	await AsyncStorage.removeItem(KEY_DEVICES_CACHE).catch(() => { })
	await AsyncStorage.removeItem(KEY_REMOTE_PLAYBACK).catch(() => { })
	await saveAccount(null)
}

const persistHistory = async () => {
	await Promise.all([
		AsyncStorage.setItem(KEY_HISTORY, JSON.stringify(state.history.slice(0, MAX_LOCAL_HISTORY))).catch(() => { }),
		AsyncStorage.setItem(KEY_PENDING, JSON.stringify(state.pending.slice(-MAX_PENDING))).catch(() => { }),
	])
}

export const recordTrackListen = async ({ song, playedAt = Date.now() }) => {
	await loadAccountSync()
	if (!song?.title && !song?.id) return null
	const isoTime = new Date(playedAt).toISOString()
	const entry = {
		playId: randomId('play'),
		songId: song.id || '',
		title: song.title || song.name || '',
		artist: song.artist || (Array.isArray(song.artists) ? song.artists.join(', ') : ''),
		album: song.album || '',
		albumId: song.albumId || '',
		artistId: song.artistId || '',
		coverArt: song.coverArt || song.albumId || song.id || '',
		duration: Number(song.duration) || 0,
		playedAt: isoTime,
		deviceId: state.device.id,
		deviceName: state.device.name,
		deviceType: state.device.type,
		syncedAt: null,
	}
	state.history = mergeHistory(state.history, [entry])
	state.pending = [...state.pending, entry].slice(-MAX_PENDING)
	await persistHistory()
	emit()

	if (isDowntifyReady(global.downtify)) {
		downtifyRecordListen(global.downtify, {
			artist: entry.artist,
			playId: entry.playId,
			playedAt: entry.playedAt,
		}).catch((error) => logger.warn('Downtify', `Listen report failed: ${error?.message || error}`))
	}

	if (isSyncAccountReady()) {
		syncHistoryNow().catch(() => { })
	}
	return entry
}

export const syncHistoryNow = async () => {
	await loadAccountSync()
	if (!isSyncAccountReady()) return getSyncSnapshot()
	if (state.syncing) return getSyncSnapshot()

	state.syncing = true
	state.lastSyncError = null
	emit()
	try {
		if (state.pending.length) {
			await syncRequest(state.account.url, '/api/history', {
				token: state.account.token,
				method: 'POST',
				body: {
					device: state.device,
					entries: state.pending,
				},
			})
			const sentIds = new Set(state.pending.map((item) => item.playId))
			const nowIso = new Date().toISOString()
			state.history = state.history.map((item) => (sentIds.has(item.playId) ? { ...item, syncedAt: nowIso } : item))
			state.pending = []
		}

		const [historyRes, devicesRes, playbackRes] = await Promise.all([
			syncRequest(state.account.url, '/api/history?limit=500', { token: state.account.token }),
			syncRequest(state.account.url, '/api/devices', { token: state.account.token }).catch(() => null),
			syncRequest(state.account.url, '/api/playback', { token: state.account.token }).catch(() => null),
		])

		if (Array.isArray(historyRes?.entries)) {
			state.history = mergeHistory(state.history, historyRes.entries)
		}
		if (Array.isArray(devicesRes?.devices)) {
			state.devices = devicesRes.devices
			await AsyncStorage.setItem(KEY_DEVICES_CACHE, JSON.stringify(state.devices)).catch(() => { })
		}
		if (playbackRes?.playback !== undefined) {
			state.remotePlayback = playbackRes.playback
			await AsyncStorage.setItem(KEY_REMOTE_PLAYBACK, JSON.stringify(state.remotePlayback)).catch(() => { })
		}
		state.lastSyncAt = new Date().toISOString()
		await persistHistory()
	} catch (error) {
		state.lastSyncError = error?.message || 'Sync failed'
		logger.warn('AccountSync', `Sync failed: ${state.lastSyncError}`)
	} finally {
		state.syncing = false
		emit()
	}
	return getSyncSnapshot()
}

export const reportLivePlayback = async ({ playbackState, song, queue = null, index = 0, position = 0 }) => {
	await loadAccountSync()
	const hasTrack = Boolean(song?.id || song?.title)

	if (isDowntifyReady(global.downtify) && (playbackState === 'stopped' || hasTrack)) {
		downtifyReportPlayback(global.downtify, {
			player: `${state.device.name} (${state.device.id.slice(-6)})`,
			state: playbackState,
			track: hasTrack ? {
				track_id: song.id || '',
				title: song.title || '',
				artist: song.artist || '',
				album: song.album || '',
				duration: Number(song.duration) || 0,
			} : {},
			position,
		}).catch(() => { })
	}

	if (isSyncAccountReady() && hasTrack) {
		syncRequest(state.account.url, '/api/playback', {
			token: state.account.token,
			method: 'PUT',
			body: {
				device: state.device,
				state: playbackState,
				position: Number(position) || 0,
				index: Number(index) || 0,
				song: {
					id: song.id || '',
					title: song.title || '',
					artist: song.artist || '',
					artists: song.artists || [],
					album: song.album || '',
					albumId: song.albumId || '',
					artistId: song.artistId || '',
					coverArt: song.coverArt || song.albumId || song.id || '',
					duration: Number(song.duration) || 0,
				},
				queue: Array.isArray(queue) ? queue.slice(0, 100).map((t) => ({
					id: t.id,
					title: t.title,
					artist: t.artist,
					artists: t.artists,
					album: t.album,
					albumId: t.albumId,
					artistId: t.artistId,
					coverArt: t.coverArt,
					duration: t.duration,
				})) : undefined,
			},
		}).catch(() => { })
	}
}

export const clearLocalListeningHistory = async () => {
	await loadAccountSync()
	state.history = []
	state.pending = []
	await persistHistory()
	emit()
}
