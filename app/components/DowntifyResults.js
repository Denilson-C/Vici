import React from 'react'
import { View, ScrollView, Pressable, StyleSheet, ActivityIndicator } from 'react-native'
import { useTranslation } from 'react-i18next'

import Text from '~/components/Text'
import ImageError from '~/components/ImageError'
import SectionTitle from '~/components/SectionTitle'
import OptionsPopup from '~/components/popup/OptionsPopup'
import { useConfig } from '~/contexts/config'
import { useSettings } from '~/contexts/settings'
import { useTheme } from '~/contexts/theme'
import { getApi } from '~/utils/api'
import {
	downtifyDownloadAlbum,
	downtifyDownloadSong,
	downtifyQueue,
	downtifySearch,
	isDowntifyReady,
} from '~/utils/downtify'
import { secondToTime } from '~/utils/player'
import logger from '~/utils/logger'
import mainStyles from '~/styles/main'
import size from '~/styles/size'

const SEARCH_DELAY = 700
const POLL_INTERVAL = 3000
const REFRESH_DELAYS = [4000, 12000]
const FINAL_STATUSES = ['done', 'error', 'already']

const ERRORS = {
	auth: 'The Downtify token no longer works. Reconnect Downtify in settings.',
	locked: 'Too many attempts, try again in a few minutes',
	network: 'Could not reach the Downtify server',
	outdated: 'Downtify endpoint not found on this server',
}

const badgeText = (t, job) => {
	if (!job) return t('Download on NAS')
	if (job.status === 'queued') return t('In queue')
	if (job.status === 'downloading') return job.progress ? `${Math.round(job.progress)}%` : t('Downloading')
	if (job.status === 'done') return t('Downloaded')
	if (job.status === 'already') return t('In library')
	return t('Failed')
}

const Badge = ({ job, style = null }) => {
	const { t } = useTranslation()
	const theme = useTheme()
	const failed = job?.status === 'error'

	return (
		<View style={[styles.badge, style]}>
			<Text numberOfLines={1} style={[styles.badgeText, { color: failed ? theme.secondaryText : theme.primaryTouch }]}>
				{badgeText(t, job)}
			</Text>
		</View>
	)
}

const DowntifyResults = ({ query, onDownloaded = () => { } }) => {
	const { t } = useTranslation()
	const theme = useTheme()
	const config = useConfig()
	const settings = useSettings()
	const downtify = settings.downtify
	const enabled = isDowntifyReady(downtify)

	const [found, setFound] = React.useState(null)
	const [state, setState] = React.useState('idle')
	const [error, setError] = React.useState(null)
	const [jobs, setJobs] = React.useState({})
	const [selected, setSelected] = React.useState(null)
	const timers = React.useRef([])

	React.useEffect(() => () => timers.current.forEach(clearTimeout), [])

	const triggerLibraryRefresh = React.useCallback(() => {
		if (config?.url && config?.query) {
			getApi(config, 'startScan').catch(() => { })
		}
		REFRESH_DELAYS.forEach((delay) => timers.current.push(setTimeout(onDownloaded, delay)))
	}, [config, onDownloaded])

	React.useEffect(() => {
		if (!enabled || query.trim().length < 2) {
			setFound(null)
			setState('idle')
			return
		}
		let cancelled = false
		setState('loading')
		const timer = setTimeout(() => {
			downtifySearch(downtify, query.trim())
				.then((result) => {
					if (cancelled) return
					setFound(result)
					setState('ready')
				})
				.catch((failure) => {
					if (cancelled) return
					logger.warn('Downtify', `Search failed: ${failure.message}`)
					setError(ERRORS[failure.code] || failure.message)
					setState('error')
				})
		}, SEARCH_DELAY)
		return () => {
			cancelled = true
			clearTimeout(timer)
		}
	}, [enabled, query, downtify?.url, downtify?.token])

	React.useEffect(() => {
		const active = Object.entries(jobs).filter(([, job]) => !FINAL_STATUSES.includes(job.status))
		if (!enabled || !active.length) return
		const timer = setInterval(() => {
			downtifyQueue(downtify)
				.then((queueRows) => {
					const byId = new Map(queueRows.map((row) => [row.song_id, row]))
					let anyDone = false
					setJobs((current) => {
						const next = { ...current }
						Object.entries(current).forEach(([key, job]) => {
							if (FINAL_STATUSES.includes(job.status)) return
							if (job.songIds?.length) {
								const matched = job.songIds.map((id) => byId.get(id)).filter(Boolean)
								if (!matched.length) return
								const doneCount = matched.filter((r) => r.status === 'done').length
								const errCount = matched.filter((r) => r.status === 'error').length
								if (doneCount + errCount === matched.length) {
									next[key] = { ...job, status: doneCount > 0 ? 'done' : 'error' }
									if (doneCount > 0) anyDone = true
								} else {
									const pct = Math.round(((doneCount + errCount) / matched.length) * 100)
									next[key] = { ...job, status: 'downloading', progress: pct }
								}
							} else if (job.songId) {
								const row = byId.get(job.songId)
								if (row) {
									next[key] = { ...job, status: row.status, progress: row.progress }
									if (row.status === 'done') anyDone = true
								}
							}
						})
						return next
					})
					if (anyDone) triggerLibraryRefresh()
				})
				.catch((failure) => logger.warn('Downtify', `Queue poll failed: ${failure.message}`))
		}, POLL_INTERVAL)
		return () => clearInterval(timer)
	}, [jobs, enabled, downtify, triggerLibraryRefresh])

	const startSongDownload = (song) => {
		const key = `song:${song.song_id}`
		setJobs((current) => ({ ...current, [key]: { songId: song.song_id, status: 'downloading', progress: 0 } }))
		downtifyDownloadSong(downtify, song)
			.then((res) => {
				const already = res?.status === 'already_in_library'
				setJobs((current) => ({
					...current,
					[key]: { songId: song.song_id, status: already ? 'already' : 'done' },
				}))
				if (!already) triggerLibraryRefresh()
			})
			.catch((failure) => {
				logger.error('Downtify', `Song download failed: ${failure.message}`)
				setJobs((current) => ({ ...current, [key]: { songId: song.song_id, status: 'error' } }))
				setError(ERRORS[failure.code] || failure.message)
			})
	}

	const startAlbumDownload = (albumUrl, key) => {
		setJobs((current) => ({ ...current, [key]: { status: 'queued', songIds: [] } }))
		downtifyDownloadAlbum(downtify, { url: albumUrl })
			.then((res) => {
				const jobIds = Array.isArray(res?.job_ids) ? res.job_ids : []
				if (!jobIds.length) {
					setJobs((current) => ({ ...current, [key]: { status: 'already' } }))
					return
				}
				setJobs((current) => ({ ...current, [key]: { status: 'queued', songIds: jobIds } }))
			})
			.catch((failure) => {
				logger.error('Downtify', `Album download failed: ${failure.message}`)
				setJobs((current) => ({ ...current, [key]: { status: 'error' } }))
				setError(ERRORS[failure.code] || failure.message)
			})
	}

	const isBusy = (key) => jobs[key] && !FINAL_STATUSES.includes(jobs[key].status)

	const popupOptions = React.useMemo(() => {
		if (!selected) return []
		if (selected.kind === 'album') {
			return [
				{
					name: t('Download album on NAS'),
					icon: 'cloud-download',
					onPress: () => {
						const { item } = selected
						setSelected(null)
						startAlbumDownload(item.url, `album:${item.album_id}`)
					},
				},
			]
		}
		const { item } = selected
		return [
			{
				name: t('Only this song'),
				icon: 'music',
				onPress: () => {
					setSelected(null)
					startSongDownload(item)
				},
			},
			...(item.album_url ? [{
				name: t('Whole album'),
				icon: 'folder-open',
				onPress: () => {
					setSelected(null)
					startAlbumDownload(item.album_url, `song:${item.song_id}`)
				},
			}] : []),
		]
	}, [selected, t])

	if (!enabled || state === 'idle') return null

	if (state === 'loading') {
		return (
			<View style={styles.note}>
				<ActivityIndicator size="small" color={theme.primaryTouch} />
				<Text style={styles.noteText(theme)}>{t('Searching in Downtify…')}</Text>
			</View>
		)
	}

	if (state === 'error' && !found) {
		return (
			<View style={styles.note}>
				<Text style={styles.noteText(theme)}>{`Downtify: ${t(error)}`}</Text>
			</View>
		)
	}

	if (!found?.albums?.length && !found?.songs?.length) return null

	return (
		<>
			<SectionTitle title={t('Downtify (NAS)')} />
			<Text style={styles.hint(theme)}>{t('Tap to download to your NAS library')}</Text>
			{found.albums.length ? (
				<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.albums}>
					{found.albums.map((album) => {
						const key = `album:${album.album_id}`
						return (
							<Pressable
								key={album.album_id}
								style={({ pressed }) => ([mainStyles.opacity({ pressed }), styles.album])}
								onPress={() => {
									if (!isBusy(key)) setSelected({ kind: 'album', item: album })
								}}
							>
								<View>
									<ImageError
										style={[styles.albumCover, { backgroundColor: theme.secondaryBack }]}
										source={{ uri: album.cover_url }}
									/>
									<Badge job={jobs[key]} style={styles.coverBadge} />
								</View>
								<Text numberOfLines={1} style={styles.albumTitle(theme)}>{album.name}</Text>
								<Text numberOfLines={1} style={styles.albumArtist(theme)}>{album.artist || '-'}</Text>
							</Pressable>
						)
					})}
				</ScrollView>
			) : null}
			{found.songs.map((song) => {
				const key = `song:${song.song_id}`
				return (
					<Pressable
						key={song.song_id}
						style={({ pressed }) => ([mainStyles.opacity({ pressed }), styles.track])}
						onPress={() => {
							if (!isBusy(key)) setSelected({ kind: 'song', item: song })
						}}
					>
						<ImageError
							style={[styles.trackCover, { backgroundColor: theme.secondaryBack }]}
							source={{ uri: song.cover_url }}
						/>
						<View style={{ flex: 1 }}>
							<Text numberOfLines={1} style={{ color: theme.primaryText, fontSize: size.text.medium }}>{song.name}</Text>
							<Text numberOfLines={1} style={{ color: theme.secondaryText, fontSize: size.text.small }}>
								{[song.artists?.join(', '), song.album_name].filter(Boolean).join(' · ')}
							</Text>
						</View>
						<View style={{ alignItems: 'flex-end', gap: 4 }}>
							<Badge job={jobs[key]} />
							{song.duration ? (
								<Text style={{ color: theme.secondaryText, fontSize: 12 }}>{secondToTime(song.duration)}</Text>
							) : null}
						</View>
					</Pressable>
				)
			})}
			<OptionsPopup
				visible={selected !== null}
				close={() => setSelected(null)}
				options={popupOptions}
			/>
		</>
	)
}

const styles = StyleSheet.create({
	note: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 10,
		marginHorizontal: 20,
		marginVertical: 10,
	},
	noteText: (theme) => ({
		flex: 1,
		color: theme.secondaryText,
		fontSize: size.text.small,
	}),
	hint: (theme) => ({
		marginHorizontal: 20,
		marginTop: -6,
		marginBottom: 8,
		color: theme.secondaryText,
		fontSize: size.text.small,
	}),
	albums: {
		paddingHorizontal: 20,
		gap: 10,
		marginBottom: 8,
	},
	album: {
		width: size.image.large,
		alignItems: 'center',
	},
	albumCover: {
		width: size.image.large,
		height: size.image.large,
		marginBottom: 6,
		borderRadius: 18,
		overflow: 'hidden',
	},
	albumTitle: (theme) => ({
		color: theme.primaryText,
		fontSize: size.text.small,
		width: size.image.large,
		marginVertical: 3,
	}),
	albumArtist: (theme) => ({
		color: theme.secondaryText,
		fontSize: size.text.small,
		width: size.image.large,
	}),
	coverBadge: {
		position: 'absolute',
		left: 8,
		bottom: 14,
	},
	track: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 12,
		marginHorizontal: 20,
		marginVertical: 6,
	},
	trackCover: {
		width: size.image.small,
		height: size.image.small,
		borderRadius: 10,
	},
	badge: {
		paddingHorizontal: 8,
		paddingVertical: 3,
		borderRadius: 999,
		backgroundColor: 'rgba(14,10,15,0.78)',
	},
	badgeText: {
		fontSize: 11,
		fontWeight: 'bold',
	},
})

export default DowntifyResults
