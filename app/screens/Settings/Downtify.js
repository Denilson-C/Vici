import React from 'react'
import { View, ScrollView, ActivityIndicator, Pressable } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import Icon from 'react-native-vector-icons/FontAwesome'

import Text from '~/components/Text'
import { useSettings, useSetSettings } from '~/contexts/settings'
import { useTheme } from '~/contexts/theme'
import {
	downtifyLogin,
	downtifyMe,
	downtifyPair,
	downtifyQueue,
	isDowntifyReady,
	normalizeDowntifyUrl,
	parseDowntifyPairLink,
} from '~/utils/downtify'
import { defaultDeviceName, loadAccountSync } from '~/utils/accountSync'
import ButtonText from '~/components/settings/ButtonText'
import Header from '~/components/Header'
import OptionInput from '~/components/settings/OptionInput'
import TableItem from '~/components/settings/TableItem'
import mainStyles from '~/styles/main'
import settingStyles from '~/styles/settings'
import size from '~/styles/size'

const ERRORS = {
	auth: 'Wrong username, password, or expired pairing code',
	locked: 'Too many attempts, try again in a few minutes',
	network: 'Could not reach the Downtify server',
	outdated: 'This server is not Downtify',
	conflict: 'Password login is disabled on this server; use a pairing code',
}

const jobLabel = (t, job) => {
	if (job.status === 'downloading') return job.progress ? `${Math.round(job.progress)}%` : t('Downloading')
	if (job.status === 'queued') return t('In queue')
	if (job.status === 'done') return t('Downloaded')
	if (job.status === 'error') return t('Failed')
	return job.status || ''
}

const Downtify = () => {
	const { t } = useTranslation()
	const insets = useSafeAreaInsets()
	const theme = useTheme()
	const settings = useSettings()
	const setSettings = useSetSettings()
	const [mode, setMode] = React.useState('login')
	const [url, setUrl] = React.useState(settings.downtify?.url || '')
	const [username, setUsername] = React.useState(settings.downtify?.username || '')
	const [password, setPassword] = React.useState('')
	const [pairCode, setPairCode] = React.useState('')
	const [deviceName, setDeviceName] = React.useState(settings.downtify?.deviceName || defaultDeviceName())
	const [status, setStatus] = React.useState(null)
	const [isBusy, setIsBusy] = React.useState(false)
	const [queue, setQueue] = React.useState([])
	const [loadingQueue, setLoadingQueue] = React.useState(false)

	const connected = isDowntifyReady(settings.downtify)

	React.useEffect(() => {
		loadAccountSync().then((snap) => {
			if (!settings.downtify?.deviceName && snap?.device?.name) {
				setDeviceName(snap.device.name)
			}
		}).catch(() => { })
	}, [])

	const refreshQueue = React.useCallback(async () => {
		if (!isDowntifyReady(settings.downtify)) return
		setLoadingQueue(true)
		try {
			const [meRes, queueRes] = await Promise.all([
				downtifyMe(settings.downtify).catch(() => null),
				downtifyQueue(settings.downtify),
			])
			if (meRes?.user?.username && meRes.user.username !== settings.downtify.username) {
				setSettings({
					...settings,
					downtify: {
						...settings.downtify,
						username: meRes.user.username,
						role: meRes.user.role || settings.downtify.role,
					},
				})
			}
			setQueue(queueRes.slice(0, 15))
		} catch (error) {
			if (error.code === 'auth') {
				setStatus(t('The Downtify token is no longer valid. Connect again.'))
			}
		}
		setLoadingQueue(false)
	}, [settings, setSettings, t])

	React.useEffect(() => {
		if (connected) refreshQueue()
	}, [connected])

	const handlePairTextChange = (text) => {
		const parsed = parseDowntifyPairLink(text)
		if (parsed) {
			setUrl(parsed.url)
			setPairCode(parsed.code)
		} else {
			setPairCode(text)
		}
	}

	const connect = async () => {
		const cleanUrl = normalizeDowntifyUrl(url)
		if (!cleanUrl) return
		setStatus(null)
		setIsBusy(true)
		try {
			const auth = mode === 'pair'
				? await downtifyPair(cleanUrl, { code: pairCode, deviceName })
				: await downtifyLogin(cleanUrl, { username, password, deviceName })
			setSettings({ ...settings, downtify: auth })
			setPassword('')
			setPairCode('')
		} catch (error) {
			setStatus(t(ERRORS[error.code] || error.message || 'Could not reach the Downtify server'))
		}
		setIsBusy(false)
	}

	const disconnect = () => {
		setSettings({
			...settings,
			downtify: {
				url: '',
				token: '',
				username: '',
				role: '',
				deviceId: '',
				deviceName: '',
				serverId: '',
				serverName: '',
			},
		})
		setQueue([])
		setStatus(null)
	}

	const canSubmit = mode === 'pair'
		? Boolean(url.trim() && pairCode.trim())
		: Boolean(url.trim() && username.trim() && password)

	return (
		<ScrollView
			showsVerticalScrollIndicator={false}
			style={mainStyles.mainContainer(theme)}
			contentContainerStyle={[mainStyles.contentMainContainer(insets), settingStyles.contentMainContainer]}
		>
			<Header title="Downtify (NAS)" />

			{connected ? (
				<>
					<View style={settingStyles.optionsContainer(theme)}>
						<TableItem title={t('Server')} value={settings.downtify.serverName || 'Downtify'} />
						<TableItem title={t('Url')} value={settings.downtify.url.replace(/^https?:\/\//, '')} />
						<TableItem title={t('Username')} value={settings.downtify.username || '-'} />
						<TableItem title={t('Device')} value={settings.downtify.deviceName || deviceName} isLast />
					</View>

					<Text style={settingStyles.description(theme)}>
						{t('Search shows songs and albums from Downtify on your NAS. Tap one to download it straight to your library.')}
					</Text>

					<View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
						<Text style={[settingStyles.titleContainer(theme), { marginBottom: 5 }]}>{t('NAS Download Queue')}</Text>
						<Pressable onPress={refreshQueue} style={({ pressed }) => [mainStyles.opacity({ pressed }), { padding: 8 }]}>
							{loadingQueue
								? <ActivityIndicator size="small" color={theme.primaryTouch} />
								: <Icon name="refresh" size={16} color={theme.primaryTouch} />}
						</Pressable>
					</View>

					<View style={settingStyles.optionsContainer(theme)}>
						{queue.length ? queue.map((job, idx) => (
							<View key={`${job.song_id || idx}`} style={settingStyles.optionItem(theme, idx === queue.length - 1)}>
								<View style={{ flex: 1, marginRight: 10 }}>
									<Text numberOfLines={1} style={settingStyles.primaryText(theme)}>
										{job.song?.name || job.filename || job.song_id}
									</Text>
									{job.song?.artists?.length ? (
										<Text numberOfLines={1} style={{ color: theme.secondaryText, fontSize: size.text.small }}>
											{job.song.artists.join(', ')}
										</Text>
									) : null}
								</View>
								<Text style={{ color: job.status === 'error' ? '#E1322B' : theme.primaryTouch, fontSize: size.text.small, fontWeight: 'bold' }}>
									{jobLabel(t, job)}
								</Text>
							</View>
						)) : (
							<View style={settingStyles.optionItem(theme, true)}>
								<Text style={{ color: theme.secondaryText, fontSize: size.text.medium }}>
									{t('No active downloads in Downtify')}
								</Text>
							</View>
						)}
					</View>

					<ButtonText text={t('Disconnect')} onPress={disconnect} />
				</>
			) : (
				<>
					<View style={{ flexDirection: 'row', gap: 10, marginBottom: 15 }}>
						{[
							{ key: 'login', label: t('Password') },
							{ key: 'pair', label: t('Pairing code') },
						].map((tab) => {
							const active = mode === tab.key
							return (
								<Pressable
									key={tab.key}
									onPress={() => {
										setMode(tab.key)
										setStatus(null)
									}}
									style={{
										flex: 1,
										paddingVertical: 10,
										borderRadius: 10,
										alignItems: 'center',
										backgroundColor: active ? theme.primaryTouch : theme.secondaryBack,
									}}
								>
									<Text style={{ color: active ? theme.innerTouch : theme.primaryText, fontWeight: 'bold', fontSize: size.text.medium }}>
										{tab.label}
									</Text>
								</Pressable>
							)
						})}
					</View>

					<View style={settingStyles.optionsContainer(theme, true)}>
						<OptionInput
							title={t('Address')}
							placeholder="http://192.168.1.50:8000"
							value={url}
							onChangeText={setUrl}
							inputMode="url"
						/>
						{mode === 'login' ? (
							<>
								<OptionInput
									title={t('Username')}
									placeholder={t('Username')}
									value={username}
									onChangeText={setUsername}
									autoComplete="username"
								/>
								<OptionInput
									title={t('Password')}
									placeholder="••••••••"
									value={password}
									onChangeText={setPassword}
									isPassword
								/>
							</>
						) : (
							<OptionInput
								title={t('Code')}
								placeholder="XXXX-XXXX"
								value={pairCode}
								onChangeText={handlePairTextChange}
							/>
						)}
						<OptionInput
							title={t('Device')}
							placeholder="PC / Celular / Tablet"
							value={deviceName}
							onChangeText={setDeviceName}
							isLast
						/>
					</View>

					<Text style={settingStyles.description(theme)}>
						{mode === 'login'
							? t('Sign in with your Downtify NAS account to search and download tracks straight to your server.')
							: t('Open Downtify on your NAS (Settings → Apps → Pair a phone) and enter the 8-character code or downtify:// link.')}
					</Text>

					{isBusy
						? <ActivityIndicator size="large" color={theme.primaryTouch} style={{ marginBottom: 20 }} />
						: <ButtonText text={t('Connect')} onPress={connect} disabled={!canSubmit} />}
				</>
			)}

			{status ? (
				<Text style={[settingStyles.description(theme), { color: '#E1322B' }]}>{status}</Text>
			) : null}
		</ScrollView>
	)
}

export default Downtify
