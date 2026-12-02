import React from 'react'
import { View, FlatList, Pressable, StyleSheet, ActivityIndicator } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import Icon from 'react-native-vector-icons/FontAwesome'

import Text from '~/components/Text'
import Header from '~/components/Header'
import ImageError from '~/components/ImageError'
import GlassView from '~/components/GlassView'
import { useConfig } from '~/contexts/config'
import { useSongDispatch } from '~/contexts/song'
import { useTheme } from '~/contexts/theme'
import {
	deviceTypeIcon,
	getSyncSnapshot,
	isSyncAccountReady,
	loadAccountSync,
	subscribeSync,
	syncHistoryNow,
} from '~/utils/accountSync'
import { playSong } from '~/utils/player'
import { urlCover } from '~/utils/url'
import mainStyles from '~/styles/main'
import size from '~/styles/size'

const FILTERS = [
	{ key: 'all', label: 'All', icon: 'globe' },
	{ key: 'pc', label: 'PC', icon: 'desktop' },
	{ key: 'phone', label: 'Celular', icon: 'mobile' },
	{ key: 'tablet', label: 'Tablet', icon: 'tablet' },
]

const formatTime = (iso) => {
	if (!iso) return ''
	try {
		const date = new Date(iso)
		const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
		if (diffSec < 60) return 'agora'
		if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`
		if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`
		return date.toLocaleDateString()
	} catch {
		return ''
	}
}

const toPlayableSong = (entry) => ({
	id: entry.songId || entry.id,
	title: entry.title,
	artist: entry.artist,
	artists: entry.artists || [],
	album: entry.album,
	albumId: entry.albumId,
	artistId: entry.artistId,
	coverArt: entry.coverArt || entry.albumId || entry.songId,
	duration: entry.duration || 0,
	mediaType: 'song',
})

const ListeningHistory = ({ navigation }) => {
	const { t } = useTranslation()
	const insets = useSafeAreaInsets()
	const theme = useTheme()
	const config = useConfig()
	const songDispatch = useSongDispatch()
	const [snapshot, setSnapshot] = React.useState(getSyncSnapshot)
	const [filter, setFilter] = React.useState('all')

	React.useEffect(() => {
		const unsub = subscribeSync(setSnapshot)
		loadAccountSync().then(() => {
			if (isSyncAccountReady()) syncHistoryNow().catch(() => { })
		})
		return unsub
	}, [])

	const entries = React.useMemo(() => {
		if (filter === 'all') return snapshot.history
		return snapshot.history.filter((item) => item.deviceType === filter)
	}, [snapshot.history, filter])

	const remote = snapshot.remotePlayback
	const showRemote = Boolean(
		remote?.song?.id
		&& remote?.device?.id
		&& remote.device.id !== snapshot.device?.id
	)

	const resumeFromRemote = () => {
		if (!remote?.song?.id) return
		const queue = remote.queue?.length ? remote.queue : [remote.song]
		const idx = Math.max(0, queue.findIndex((item) => item.id === remote.song.id))
		playSong(config, songDispatch, queue, idx)
	}

	const playEntry = (entry) => {
		if (!entry.songId) return
		const playable = entries
			.filter((item) => item.songId)
			.map(toPlayableSong)
		const idx = Math.max(0, playable.findIndex((item) => item.id === entry.songId))
		playSong(config, songDispatch, playable, idx)
	}

	return (
		<View style={[mainStyles.mainContainer(theme), mainStyles.contentMainContainer(insets)]}>
			<View style={styles.headerRow}>
				<View style={{ flex: 1 }}>
					<Header title={t('Listening History')} />
				</View>
				<Pressable
					onPress={() => (isSyncAccountReady(snapshot.account) ? syncHistoryNow() : navigation.navigate('SettingsStack', { screen: 'Settings/Account' }))}
					style={({ pressed }) => [mainStyles.opacity({ pressed }), styles.syncButton, { backgroundColor: theme.secondaryBack }]}
				>
					{snapshot.syncing ? (
						<ActivityIndicator size="small" color={theme.primaryTouch} />
					) : (
						<>
							<Icon name={isSyncAccountReady(snapshot.account) ? 'refresh' : 'user-circle-o'} size={14} color={theme.primaryTouch} />
							<Text style={{ color: theme.primaryText, fontSize: size.text.small, fontWeight: 'bold' }}>
								{isSyncAccountReady(snapshot.account) ? t('Sync') : t('Account')}
							</Text>
						</>
					)}
				</Pressable>
			</View>

			{showRemote ? (
				<GlassView radius={18} intensity={0.45} style={styles.remoteCard}>
					<Pressable onPress={resumeFromRemote} style={({ pressed }) => [mainStyles.opacity({ pressed }), styles.remoteInner]}>
						<ImageError source={{ uri: urlCover(config, remote.song, 120) }} style={styles.remoteCover} />
						<View style={{ flex: 1 }}>
							<Text numberOfLines={1} style={{ color: theme.primaryTouch, fontSize: 12, fontWeight: 'bold' }}>
								{t('Continue from')} {remote.device.name}
							</Text>
							<Text numberOfLines={1} style={{ color: theme.primaryText, fontSize: size.text.medium, fontWeight: 'bold' }}>
								{remote.song.title}
							</Text>
							<Text numberOfLines={1} style={{ color: theme.secondaryText, fontSize: size.text.small }}>
								{remote.song.artist}
							</Text>
						</View>
						<View style={[styles.playPill, { backgroundColor: theme.primaryTouch }]}>
							<Icon name="play" size={12} color={theme.innerTouch} />
						</View>
					</Pressable>
				</GlassView>
			) : null}

			<View style={styles.filterRow}>
				{FILTERS.map((item) => {
					const active = filter === item.key
					return (
						<Pressable
							key={item.key}
							onPress={() => setFilter(item.key)}
							style={[
								styles.filterChip,
								{ backgroundColor: active ? theme.primaryTouch : theme.secondaryBack },
							]}
						>
							<Icon name={item.icon} size={13} color={active ? theme.innerTouch : theme.secondaryText} />
							<Text style={{ color: active ? theme.innerTouch : theme.primaryText, fontSize: size.text.small, fontWeight: 'bold' }}>
								{t(item.label)}
							</Text>
						</Pressable>
					)
				})}
			</View>

			<FlatList
				data={entries}
				keyExtractor={(item) => item.playId}
				contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 110 }}
				ListEmptyComponent={
					<Text style={{ color: theme.secondaryText, textAlign: 'center', marginTop: 40, fontSize: size.text.medium }}>
						{t('No listening history yet')}
					</Text>
				}
				renderItem={({ item }) => (
					<Pressable
						onPress={() => playEntry(item)}
						style={({ pressed }) => [mainStyles.opacity({ pressed }), styles.row]}
					>
						<ImageError
							source={{ uri: urlCover(config, toPlayableSong(item), 120) }}
							style={[styles.cover, { backgroundColor: theme.secondaryBack }]}
						/>
						<View style={{ flex: 1, minWidth: 0 }}>
							<Text numberOfLines={1} style={{ color: theme.primaryText, fontSize: size.text.medium, fontWeight: '600' }}>
								{item.title}
							</Text>
							<Text numberOfLines={1} style={{ color: theme.secondaryText, fontSize: size.text.small }}>
								{[item.artist, item.album].filter(Boolean).join(' · ')}
							</Text>
						</View>
						<View style={{ alignItems: 'flex-end', gap: 4 }}>
							<View style={[styles.deviceBadge, { backgroundColor: theme.secondaryBack }]}>
								<Icon name={deviceTypeIcon(item.deviceType)} size={11} color={theme.primaryTouch} />
								<Text style={{ color: theme.primaryText, fontSize: 11 }}>{item.deviceName || item.deviceType}</Text>
							</View>
							<Text style={{ color: theme.secondaryText, fontSize: 11 }}>{formatTime(item.playedAt)}</Text>
						</View>
					</Pressable>
				)}
			/>
		</View>
	)
}

const styles = StyleSheet.create({
	headerRow: {
		flexDirection: 'row',
		alignItems: 'center',
		paddingRight: 20,
	},
	syncButton: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 6,
		paddingHorizontal: 12,
		paddingVertical: 8,
		borderRadius: 999,
	},
	remoteCard: {
		marginHorizontal: 20,
		marginBottom: 12,
	},
	remoteInner: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 12,
		padding: 12,
	},
	remoteCover: {
		width: 48,
		height: 48,
		borderRadius: 10,
	},
	playPill: {
		width: 34,
		height: 34,
		borderRadius: 17,
		alignItems: 'center',
		justifyContent: 'center',
	},
	filterRow: {
		flexDirection: 'row',
		gap: 8,
		paddingHorizontal: 20,
		marginBottom: 12,
	},
	filterChip: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 6,
		paddingHorizontal: 12,
		paddingVertical: 7,
		borderRadius: 999,
	},
	row: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 12,
		paddingVertical: 8,
	},
	cover: {
		width: size.image.small,
		height: size.image.small,
		borderRadius: 10,
	},
	deviceBadge: {
		flexDirection: 'row',
		alignItems: 'center',
		gap: 5,
		paddingHorizontal: 8,
		paddingVertical: 3,
		borderRadius: 999,
	},
})

export default ListeningHistory
