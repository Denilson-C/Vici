const http = require('node:http')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const PORT = Number(process.env.PORT || 8787)
const HOST = process.env.HOST || '0.0.0.0'
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'))
const DB_FILE = path.join(DATA_DIR, 'db.json')
const MAX_HISTORY_PER_USER = Number(process.env.MAX_HISTORY || 5000)
const MAX_BODY_BYTES = 2 * 1024 * 1024

fs.mkdirSync(DATA_DIR, { recursive: true })

const loadDb = () => {
	if (!fs.existsSync(DB_FILE)) return { users: {}, tokens: {}, history: {}, devices: {}, playback: {} }
	try {
		const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'))
		return {
			users: raw.users || {},
			tokens: raw.tokens || {},
			history: raw.history || {},
			devices: raw.devices || {},
			playback: raw.playback || {},
		}
	} catch {
		return { users: {}, tokens: {}, history: {}, devices: {}, playback: {} }
	}
}

let db = loadDb()

const saveDb = () => {
	const tmp = `${DB_FILE}.tmp`
	fs.writeFileSync(tmp, JSON.stringify(db, null, 2))
	fs.renameSync(tmp, DB_FILE)
}

const hashPassword = (password, salt = crypto.randomBytes(16).toString('hex')) => {
	const derived = crypto.scryptSync(password, salt, 64).toString('hex')
	return `${salt}:${derived}`
}

const verifyPassword = (password, stored) => {
	const [salt, hash] = String(stored || '').split(':')
	if (!salt || !hash) return false
	const derived = crypto.scryptSync(password, salt, 64)
	const expected = Buffer.from(hash, 'hex')
	if (derived.length !== expected.length) return false
	return crypto.timingSafeEqual(derived, expected)
}

const newToken = () => `vici_${crypto.randomBytes(24).toString('base64url')}`

const sendJson = (res, status, data) => {
	const body = JSON.stringify(data)
	res.writeHead(status, {
		'Content-Type': 'application/json; charset=utf-8',
		'Access-Control-Allow-Origin': '*',
		'Access-Control-Allow-Headers': 'Authorization, Content-Type',
		'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
	})
	res.end(body)
}

const readBody = (req) => new Promise((resolve, reject) => {
	const chunks = []
	let total = 0
	req.on('data', (chunk) => {
		total += chunk.length
		if (total > MAX_BODY_BYTES) {
			reject(Object.assign(new Error('Payload too large'), { status: 413 }))
			req.destroy()
			return
		}
		chunks.push(chunk)
	})
	req.on('end', () => {
		if (!chunks.length) return resolve({})
		try {
			resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
		} catch {
			reject(Object.assign(new Error('Invalid JSON'), { status: 400 }))
		}
	})
	req.on('error', reject)
})

const authenticate = (req) => {
	const header = String(req.headers.authorization || '')
	const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
	if (!token) return null
	const session = db.tokens[token]
	if (!session) return null
	const user = db.users[session.userKey]
	if (!user) return null
	return { user, userKey: session.userKey, token }
}

const upsertDevice = (userKey, device) => {
	if (!device?.id) return
	if (!db.devices[userKey]) db.devices[userKey] = {}
	db.devices[userKey][device.id] = {
		id: String(device.id).slice(0, 64),
		name: String(device.name || 'Device').slice(0, 48),
		type: ['pc', 'phone', 'tablet'].includes(device.type) ? device.type : 'phone',
		lastSeenAt: new Date().toISOString(),
	}
}

const sanitizeEntry = (entry, fallbackDevice) => {
	if (!entry?.playId) return null
	return {
		playId: String(entry.playId).slice(0, 96),
		songId: String(entry.songId || '').slice(0, 128),
		title: String(entry.title || '').slice(0, 200),
		artist: String(entry.artist || '').slice(0, 200),
		artists: Array.isArray(entry.artists) ? entry.artists.slice(0, 12) : [],
		album: String(entry.album || '').slice(0, 200),
		albumId: String(entry.albumId || '').slice(0, 128),
		artistId: String(entry.artistId || '').slice(0, 128),
		coverArt: String(entry.coverArt || '').slice(0, 256),
		duration: Number(entry.duration) || 0,
		playedAt: entry.playedAt ? new Date(entry.playedAt).toISOString() : new Date().toISOString(),
		deviceId: String(entry.deviceId || fallbackDevice?.id || '').slice(0, 64),
		deviceName: String(entry.deviceName || fallbackDevice?.name || 'Device').slice(0, 48),
		deviceType: ['pc', 'phone', 'tablet'].includes(entry.deviceType) ? entry.deviceType : (fallbackDevice?.type || 'phone'),
		syncedAt: new Date().toISOString(),
	}
}

const handleRequest = async (req, res) => {
	if (req.method === 'OPTIONS') return sendJson(res, 204, {})

	const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`)
	const pathname = url.pathname

	if (req.method === 'GET' && pathname === '/health') {
		return sendJson(res, 200, { ok: true, service: 'vici-sync' })
	}

	if (req.method === 'POST' && (pathname === '/api/auth/register' || pathname === '/api/auth/login')) {
		const body = await readBody(req)
		const username = String(body.username || '').trim()
		const password = String(body.password || '')
		if (username.length < 2 || password.length < 4) {
			return sendJson(res, 400, { error: 'Username (min 2 chars) and password (min 4 chars) are required' })
		}
		const userKey = username.toLowerCase()
		if (pathname === '/api/auth/register') {
			if (db.users[userKey]) return sendJson(res, 409, { error: 'Account already exists' })
			db.users[userKey] = {
				id: crypto.randomUUID(),
				username,
				passwordHash: hashPassword(password),
				createdAt: new Date().toISOString(),
			}
		} else {
			const existing = db.users[userKey]
			if (!existing || !verifyPassword(password, existing.passwordHash)) {
				return sendJson(res, 401, { error: 'Invalid username or password' })
			}
		}
		const token = newToken()
		db.tokens[token] = { userKey, createdAt: new Date().toISOString() }
		upsertDevice(userKey, body.device)
		saveDb()
		const user = db.users[userKey]
		return sendJson(res, 200, {
			token,
			user: { id: user.id, username: user.username },
		})
	}

	const auth = authenticate(req)
	if (!auth) return sendJson(res, 401, { error: 'Authentication required' })
	const { user, userKey } = auth

	if (req.method === 'GET' && pathname === '/api/me') {
		return sendJson(res, 200, { user: { id: user.id, username: user.username } })
	}

	if (req.method === 'GET' && pathname === '/api/devices') {
		const devices = Object.values(db.devices[userKey] || {})
			.sort((a, b) => new Date(b.lastSeenAt) - new Date(a.lastSeenAt))
		return sendJson(res, 200, { devices })
	}

	if (req.method === 'GET' && pathname === '/api/history') {
		const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 500), 1), MAX_HISTORY_PER_USER)
		const deviceType = url.searchParams.get('deviceType') || ''
		let entries = db.history[userKey] || []
		if (deviceType) entries = entries.filter((e) => e.deviceType === deviceType)
		return sendJson(res, 200, { entries: entries.slice(0, limit) })
	}

	if (req.method === 'POST' && pathname === '/api/history') {
		const body = await readBody(req)
		upsertDevice(userKey, body.device)
		const incoming = Array.isArray(body.entries) ? body.entries : []
		const existing = db.history[userKey] || []
		const map = new Map(existing.map((item) => [item.playId, item]))
		let added = 0
		for (const raw of incoming) {
			const clean = sanitizeEntry(raw, body.device)
			if (!clean) continue
			if (!map.has(clean.playId)) added += 1
			map.set(clean.playId, clean)
		}
		db.history[userKey] = Array.from(map.values())
			.sort((a, b) => new Date(b.playedAt) - new Date(a.playedAt))
			.slice(0, MAX_HISTORY_PER_USER)
		saveDb()
		return sendJson(res, 200, { ok: true, added, total: db.history[userKey].length })
	}

	if (req.method === 'GET' && pathname === '/api/playback') {
		return sendJson(res, 200, { playback: db.playback[userKey] || null })
	}

	if (req.method === 'PUT' && pathname === '/api/playback') {
		const body = await readBody(req)
		upsertDevice(userKey, body.device)
		if (body.song) {
			db.playback[userKey] = {
				device: body.device || null,
				state: String(body.state || 'playing'),
				position: Number(body.position) || 0,
				index: Number(body.index) || 0,
				song: body.song,
				queue: Array.isArray(body.queue) ? body.queue.slice(0, 100) : [],
				updatedAt: new Date().toISOString(),
			}
			saveDb()
		}
		return sendJson(res, 200, { ok: true, playback: db.playback[userKey] || null })
	}

	return sendJson(res, 404, { error: 'Not found' })
}

const server = http.createServer((req, res) => {
	handleRequest(req, res).catch((err) => {
		const status = err?.status || 500
		sendJson(res, status, { error: err?.message || 'Internal error' })
	})
})

if (require.main === module) {
	server.listen(PORT, HOST, () => {
		console.log(`Vici Sync Server listening on http://${HOST}:${PORT}`)
	})
}

module.exports = { server, handleRequest }
