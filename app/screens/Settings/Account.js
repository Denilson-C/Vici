import React from 'react'
import { View, ScrollView, ActivityIndicator, Pressable } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import Icon from 'react-native-vector-icons/FontAwesome'

import Text from '~/components/Text'
import { useConfig } from '~/contexts/config'
import { useSettings } from '~/contexts/settings'
import { useTheme } from '~/contexts/theme'
import {
	deviceTypeIcon,
	disconnectSyncAccount,
	getSyncSnapshot,
	isSyncAccountReady,
	loadAccountSync,
	setDeviceInfo,
	subscribeSync,
	syncHistoryNow,
	syncServerAuth,
} from '~/utils/accountSync'
import { isDowntifyReady } from '~/utils/downtify'
import ButtonMenu from '~/components/settings/ButtonMenu'
import ButtonText from '~/components/settings/ButtonText'
import Header from '~/components/Header'
import OptionInput from '~/components/settings/OptionInput'
import TableItem from '~/components/settings/TableItem'
import mainStyles from '~/styles/main'
import settingStyles from '~/styles/settings'
import size from '~/styles/size'

const DEVICE_TYPES = [
	{ key: 'pc', label: 'PC', icon: 'desktop' },
	{ key: 'phone', label: 'Celular', icon: 'mobile' },
	{ key: 'tablet', label: 'Tablet', icon: 'tablet' },
]

const formatWhen = (iso) => {
	if (!iso) return '-'
	try {
		return new Date(iso).toLocaleString()
	} catch {
		return iso
	}
}

const Account = ({ navigation }) => {
	const { t } = useTranslation()
	const insets = useSafeAreaInsets()
	const theme = useTheme()
	const config = useConfig()
	const settings = useSettings()

	const [snapshot, setSnapshot] = React.useState(getSyncSnapshot)
	const [deviceName, setDeviceName] = React.useState(snapshot.device?.name || '')
	const [deviceType, setDeviceType] = React.useState(snapshot.device?.type || 'pc')
	const [deviceSaved, setDeviceSaved] = React.useState(false)

	const [authMode, setAuthMode] = React.useState('login')
	const [syncUrl, setSyncUrl] = React.useState(snapshot.account?.url || '')
	const [username, setUsername] = React.useState(snapshot.account?.username || config?.username || '')
	const [password, setPassword] = React.useState('')
	const [busy, setBusy] = React.useState(false)
	const [error, setError] = React.useState(null)

	React.useEffect(() => {
		const unsub = subscribeSync((next) => {
			setSnapshot(next)
			if (next.device) {
				setDeviceName((prev) => prev || next.device.name)
				setDeviceType(next.device.type)
			}
		})
		loadAccountSync().then((snap) => {
			setSnapshot(snap)
			if (snap.device) {
				setDeviceName(snap.device.name)
				setDeviceType(snap.device.type)
			}
			if (snap.account?.url) setSyncUrl(snap.account.url)
			if (snap.account?.username) setUsername(snap.account.username)
		})
		return unsub
	}, [])

	const saveDevice = async (nextType = deviceType) => {
		await setDeviceInfo({ name: deviceName, type: nextType })
		setDeviceSaved(true)
		setTimeout(() => setDeviceSaved(false), 1800)
		if (isSyncAccountReady()) syncHistoryNow().catch(() => { })
	}

	const submitAuth = async () => {
		if (!syncUrl.trim() || !username.trim() || !password) return
		setBusy(true)
		setError(null)
		try {
			await setDeviceInfo({ name: deviceName, type: deviceType })
			await syncServerAuth({ url: syncUrl, username, password, mode: authMode })
			setPassword('')
		} catch (err) {
			setError(err?.message || t('Sync connection failed'))
		}
		setBusy(false)
	}

	const logout = async () => {
		await disconnectSyncAccount()
		setError(null)
	}

	const connected = isSyncAccountReady(snapshot.account)

	return (
		<ScrollView
			showsVerticalScrollIndicator={false}
			style={mainStyles.mainContainer(theme)}
			contentContainerStyle={[mainStyles.contentMainContainer(insets), settingStyles.contentMainContainer]}
		>
			<Header title={t('Account & Sync')} />

			<Text style={settingStyles.titleContainer(theme)}>{t('This device')}</Text>
			<View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
				{DEVICE_TYPES.map((item) => {
					const active = deviceType === item.key
					return (
						<Pressable
							key={item.key}
							onPress={() => {
								setDeviceType(item.key)
								saveDevice(item.key)
							}}
							style={{
								flex: 1,
								flexDirection: 'row',
								alignItems: 'center',
								justifyContent: 'center',
								gap: 6,
								paddingVertical: 10,
								borderRadius: 10,
								backgroundColor: active ? theme.primaryTouch : theme.secondaryBack,
							}}
						>
							<Icon name={item.icon} size={15} color={active ? theme.innerTouch : theme.primaryText} />
							<Text style={{ color: active ? theme.innerTouch : theme.primaryText, fontWeight: 'bold', fontSize: size.text.small }}>
								{item.label}
							</Text>
						</Pressable>
					)
				})}
			</View>

			<View style={settingStyles.optionsContainer(theme, true)}>
				<OptionInput
					title={t('Device name')}
					placeholder="PC / Celular / Tablet"
					value={deviceName}
					onChangeText={setDeviceName}
				/>
				<TableItem title={t('Device ID')} value={snapshot.device?.id?.slice(-8) || '-'} isLast />
			</View>
			<ButtonText
				text={deviceSaved ? t('Device saved') : t('Save device name')}
				onPress={() => saveDevice(deviceType)}
			/>

			<Text style={settingStyles.titleContainer(theme)}>{t('Linked services')}</Text>
			<View style={settingStyles.optionsContainer(theme)}>
				<TableItem
					title="Navidrome / Subsonic"
					value={config?.username ? `${config.username}` : t('Not connected')}
				/>
				<TableItem
					title="Downtify (NAS)"
					value={isDowntifyReady(settings.downtify) ? (settings.downtify.username || t('Connected')) : t('Not connected')}
					isLast
				/>
			</View>

			<Text style={settingStyles.titleContainer(theme)}>{t('Listening history & Sync')}</Text>
			<View style={settingStyles.optionsContainer(theme)}>
				<ButtonMenu
					title={t('Listening History')}
					endText={`${snapshot.history.length}`}
					icon="history"
					onPress={() => navigation.navigate('ListeningHistory')}
					isLast={!connected}
				/>
				{connected ? (
					<>
						<TableItem title={t('Account')} value={snapshot.account.username} />
						<TableItem title={t('Sync server')} value={snapshot.account.url.replace(/^https?:\/\//, '')} />
						<TableItem title={t('Waiting to sync')} value={`${snapshot.pendingCount}`} />
						<TableItem title={t('Last sync')} value={formatWhen(snapshot.lastSyncAt)} isLast />
					</>
				) : null}
			</View>

			{connected ? (
				<>
					{snapshot.lastSyncError ? (
						<Text style={[settingStyles.description(theme), { color: '#E1322B' }]}>{snapshot.lastSyncError}</Text>
					) : null}
					<ButtonText
						text={snapshot.syncing ? t('Syncing…') : t('Sync now')}
						onPress={() => syncHistoryNow()}
						disabled={snapshot.syncing}
					/>

					{snapshot.devices?.length ? (
						<>
							<Text style={settingStyles.titleContainer(theme)}>{t('Connected devices')}</Text>
							<View style={settingStyles.optionsContainer(theme)}>
								{snapshot.devices.map((dev, idx) => (
									<View key={dev.id} style={settingStyles.optionItem(theme, idx === snapshot.devices.length - 1)}>
										<Icon name={deviceTypeIcon(dev.type)} size={16} color={theme.primaryTouch} style={{ width: 24, textAlign: 'center', marginRight: 10 }} />
										<View style={{ flex: 1 }}>
											<Text numberOfLines={1} style={settingStyles.primaryText(theme)}>
												{dev.name}{dev.id === snapshot.device?.id ? ` (${t('This device')})` : ''}
											</Text>
											<Text numberOfLines={1} style={{ color: theme.secondaryText, fontSize: size.text.small }}>
												{formatWhen(dev.lastSeenAt)}
											</Text>
										</View>
									</View>
								))}
							</View>
						</>
					) : null}

					<ButtonText text={t('Sign out')} onPress={logout} />
				</>
			) : (
				<>
					<View style={{ flexDirection: 'row', gap: 10, marginTop: 10, marginBottom: 12 }}>
						{[
							{ key: 'login', label: t('Sign in') },
							{ key: 'register', label: t('Create account') },
						].map((tab) => {
							const active = authMode === tab.key
							return (
								<Pressable
									key={tab.key}
									onPress={() => {
										setAuthMode(tab.key)
										setError(null)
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
							title={t('Sync server')}
							placeholder="http://192.168.1.50:8787"
							value={syncUrl}
							onChangeText={setSyncUrl}
							inputMode="url"
						/>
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
							isLast
						/>
					</View>
					<Text style={settingStyles.description(theme)}>
						{t('Connect to your NAS Vici Sync server to sync your account, listening history, and active queue across PC, phone, and tablet.')}
					</Text>
					{busy
						? <ActivityIndicator size="large" color={theme.primaryTouch} style={{ marginBottom: 20 }} />
						: <ButtonText text={authMode === 'register' ? t('Create account') : t('Sign in')} onPress={submitAuth} disabled={!syncUrl.trim() || !username.trim() || !password} />}
					{error ? (
						<Text style={[settingStyles.description(theme), { color: '#E1322B' }]}>{error}</Text>
					) : null}
				</>
			)}
		</ScrollView>
	)
}

export default Account
