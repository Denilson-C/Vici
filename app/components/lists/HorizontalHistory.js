import React from 'react'
import { View, ScrollView, Pressable, StyleSheet } from 'react-native'
import Icon from 'react-native-vector-icons/FontAwesome'

import Text from '~/components/Text'
import ImageError from '~/components/ImageError'
import { useConfig } from '~/contexts/config'
import { useSongDispatch } from '~/contexts/song'
import { useTheme } from '~/contexts/theme'
import { deviceTypeIcon } from '~/utils/accountSync'
import { playSong } from '~/utils/player'
import { urlCover } from '~/utils/url'
import mainStyles from '~/styles/main'
import size from '~/styles/size'

const HorizontalHistory = ({ history = [] }) => {
	const theme = useTheme()
	const config = useConfig()
	const songDispatch = useSongDispatch()

	if (!history?.length) return null

	const playable = history
		.filter((item) => item.songId)
		.slice(0, 20)
		.map((item) => ({
			id: item.songId,
			title: item.title,
			artist: item.artist,
			artists: item.artists || [],
			album: item.album,
			albumId: item.albumId,
			artistId: item.artistId,
			coverArt: item.coverArt || item.albumId || item.songId,
			duration: item.duration || 0,
			mediaType: 'song',
		}))

	return (
		<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.list}>
			{history.slice(0, 15).map((item) => {
				const coverSong = {
					id: item.songId,
					albumId: item.albumId,
					coverArt: item.coverArt || item.albumId || item.songId,
					mediaType: 'song',
				}
				return (
					<Pressable
						key={item.playId}
						style={({ pressed }) => [mainStyles.opacity({ pressed }), styles.card]}
						onPress={() => {
							if (!item.songId || !playable.length) return
							const idx = Math.max(0, playable.findIndex((p) => p.id === item.songId))
							playSong(config, songDispatch, playable, idx)
						}}
					>
						<View>
							<ImageError
								source={{ uri: urlCover(config, coverSong, 200) }}
								style={[styles.cover, { backgroundColor: theme.secondaryBack }]}
							/>
							<View style={styles.badge}>
								<Icon name={deviceTypeIcon(item.deviceType)} size={10} color={theme.primaryTouch} />
								<Text numberOfLines={1} style={styles.badgeText}>{item.deviceName || item.deviceType}</Text>
							</View>
						</View>
						<Text numberOfLines={1} style={{ color: theme.primaryText, fontSize: size.text.small, marginTop: 4 }}>
							{item.title}
						</Text>
						<Text numberOfLines={1} style={{ color: theme.secondaryText, fontSize: size.text.small }}>
							{item.artist}
						</Text>
					</Pressable>
				)
			})}
		</ScrollView>
	)
}

const styles = StyleSheet.create({
	list: {
		paddingHorizontal: 20,
		gap: 10,
	},
	card: {
		width: size.image.large,
	},
	cover: {
		width: size.image.large,
		height: size.image.large,
		borderRadius: 18,
	},
	badge: {
		position: 'absolute',
		left: 8,
		bottom: 8,
		flexDirection: 'row',
		alignItems: 'center',
		gap: 4,
		paddingHorizontal: 7,
		paddingVertical: 3,
		borderRadius: 999,
		backgroundColor: 'rgba(14,10,15,0.78)',
	},
	badgeText: {
		color: '#F6F0E8',
		fontSize: 10,
		fontWeight: 'bold',
		maxWidth: 72,
	},
})

export default HorizontalHistory
