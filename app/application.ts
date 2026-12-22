import EventEmitter from "node:events"
import { readFileSync } from "node:fs"
import path from "node:path"
import bplist from "bplist-parser"
import {
	BrowserWindow,
	type IpcMainEvent,
	Menu,
	type MenuItemConstructorOptions,
	type NativeImage,
	Notification,
	type Rectangle,
	type Tray,
	app,
	clipboard,
	dialog,
	globalShortcut,
	ipcMain,
	nativeImage,
	nativeTheme,
	screen,
	shell,
} from "electron"
import serve from "electron-serve"

import { loginLinks } from "~/lib/login"

import { CoverPreview } from "./cover-preview"
import { type Song, findCover, forgetCovers } from "./covers"
import * as credentials from "./credentials"
import * as discogs from "./discogs"
import * as history from "./history"
import { type LiveTrack, NTSLiveTracks } from "./live-tracks"
import { isOpenAtLogin, setOpenAtLogin } from "./login-item"
import { MacUpdates } from "./mac-updates"
import { menuBarPlaces } from "./menu-bar-places"
import * as preferences from "./preferences"
import { show } from "./show"
import {
	SongStrip,
	type StripButton,
	type StripButtons,
	type StripPlace,
} from "./song-strip"
import { type TrackService, trackServices } from "./track-services"
import { Updates } from "./updates"
import {
	HIDDEN_FLAG,
	forgetTaskbarInk,
	isWindows,
	menuText,
	pointerOver,
	shortcutURL,
	taskbarInk,
	trayIcon,
	windowPlace,
} from "./windows"

import channelOnePlaying from "../logos/channel-1-playing.png"
import channelOneSolid from "../logos/channel-1-solid.png"
import channelOne from "../logos/channel-1.png"
import channelTwoPlaying from "../logos/channel-2-playing.png"
import channelTwoSolid from "../logos/channel-2-solid.png"
import channelTwo from "../logos/channel-2.png"
import menubarBadgeOne from "../logos/menu-badge-1.png"
import menubarBadgeTwo from "../logos/menu-badge-2.png"
import menubar from "../logos/menu.png"

const loadURL = serve({ directory: "client" })

const WINDOW_SIZE = { width: 360, height: 270 }

// Control-N is free on a Mac, but on Windows it's "new window" everywhere.
const TOGGLE_SHORTCUT = isWindows ? "Control+Alt+N" : "Control+N"

export type TrackSearch = {
	service: TrackService | "lyrics"
	artist: string
	title: string
}

type MixtapeMenu = {
	list: { alias: string; title: string }[]
	selected: string | null
	playing: boolean
	/** The mixtape the dial points at, which is heard once the dial rests. */
	dial?: { title: string; icon: string; color: string } | null
	/** The selected mixtape: its name, white icon and stream URL. */
	current?: {
		title: string
		icon: string
		stream: string
		/** The mixtape card's colour, for its badge on the logo. */
		color: string
	} | null
}

type Live = 1 | 2

/** Where the 1 and 2 buttons are: on Windows, "strip" is below the song. */
type ChannelButtons = "tray" | "strip" | "hidden"

// Windows: how long a new song waits for its cover before it shows without.
const COVER_WAIT_MS = 300

export class NTSApplication {
	mixtapes: MixtapeMenu = { list: [], selected: null, playing: false }
	// What is playing (1, 2, "mixtape", "show" or null) and what's on live.
	playing: number | string | null = null
	liveNames: Record<Live, string | null> = { 1: null, 2: null }
	// The optional one-click play buttons for the live channels.
	channelTrays: Partial<Record<Live, Tray>> = {}
	channelButtons: ChannelButtons = "tray"
	/** Whether what's playing shows in the bar's own ink instead of in colour. */
	colorless = false
	window: BrowserWindow
	tray: Tray
	evts: EventEmitter
	production: boolean
	liveTracks: NTSLiveTracks
	// Now-playing extras, both off by default.
	notifySongs = false
	menuBarSong = false
	songAlign: "left" | "right" = "right"
	songShorten = false
	songStyle: SongStyle = "univers"
	/** Whether covers show in the tracklist, and with the song outside of it. */
	tracklistCover = false
	songCover = false
	/** The cover of the song outside the window, once found, and whose it is. */
	cover: string | null = null
	coverSong: string | null = null
	/** Mac: the cover's own menu bar item, as the song's has no colours. */
	coverTray: Tray | null = null
	coverPreview = new CoverPreview()
	// The song last shown, so a notification only fires when it changes.
	currentSong: string | null = null
	// The menu bar item showing the current song, when that's switched on.
	songTray: Tray | null = null
	/** On Windows, the song has a strip of its own instead. */
	songStrip: SongStrip | null = null
	songStripPlace: StripPlace | null = null
	/** Windows installs new versions by itself, the Mac says when there is one. */
	updates: Updates | MacUpdates | null = null

	constructor(production: boolean) {
		this.window = makeWindow()
		this.tray = makeTray()
		this.evts = new EventEmitter()
		this.production = production
		this.liveTracks = new NTSLiveTracks(this.window.webContents)
		this.liveTracks.onUpdate = () => this.updateSong()
		this.liveTracks.onRejected = () =>
			this.showNotification(
				"NTS didn't accept your saved login. Click here to log in again.",
				() => this.login(),
			)
	}

	async init() {
		this.window.on("blur", () => this.handleBlur())
		this.watchTray(this.tray)
		this.tray.setToolTip("NTS: click to open, right-click for the menu")
		this.tray.on("click", () => this.clickLogo(this.tray))
		this.tray.on("right-click", () => this.rightClickLogo(this.tray))

		// @ts-expect-error: only supported on macOS
		this.tray.on("drop-text", (_evt: IpcMainEvent, url: string) => this.openURL(url))

		// @ts-expect-error: only supported on macOS
		this.tray.on("drop-files", (_evt: IpcMainEvent, files: string[]) =>
			this.openFile(files[0]),
		)

		// Links and webloc files dropped anywhere on the window, as on the logo.
		ipcMain.on("drop-url", (_evt: IpcMainEvent, url: string) => this.openURL(url))
		ipcMain.on("drop-file", (_evt: IpcMainEvent, file: string) =>
			this.openFile(file),
		)

		this.evts.on("error", (message: string) => this.showNotification(message))

		ipcMain.on("init", this.syncPreferences.bind(this))

		ipcMain.on("close", () => this.close())
		ipcMain.on("logo-scrolled", () => {
			// On Windows the window may be next to the strip, and move with it.
			if (this.anchor !== this.songStrip) {
				this.anchor = this.tray
			}
			this.fromLogo = true
		})
		ipcMain.on("tracklist", (_evt: IpcMainEvent, channel: number | string) =>
			this.openTracklist(channel),
		)
		ipcMain.on("my-nts", () => this.openMyNTS())
		ipcMain.on("explore", () => this.openExplore())
		ipcMain.on("login-link", (_evt: IpcMainEvent, to: keyof typeof loginLinks) => {
			if (Object.hasOwn(loginLinks, to)) {
				shell.openExternal(loginLinks[to])
			}
		})
		ipcMain.on("playing", this.handlePlaying.bind(this))
		ipcMain.on("search-track", (_evt: IpcMainEvent, search: TrackSearch) =>
			this.searchTrack(search),
		)
		// A right-click on a song in a tracklist.
		ipcMain.on("track-menu", (_evt: IpcMainEvent, song: Song) =>
			makeSongMenu(this, song).popup({ window: this.window }),
		)
		ipcMain.handle("cover", (_evt, song: Song) => findCover(song))
		ipcMain.on(
			"live-names",
			(_evt: IpcMainEvent, names: Record<Live, string | null>) => {
				this.liveNames = names
				if (isWindows) {
					this.updateSongTray(this.currentSong)
				}
			},
		)
		ipcMain.on("mixtapes", (_evt: IpcMainEvent, mixtapes: MixtapeMenu) => {
			this.mixtapes = mixtapes
			// A different mixtape means a different track feed and badge.
			this.syncSongs()
			this.updateIcon()
		})
		// The mixtape badge is drawn in the menu bar's ink: redraw it when
		// the look changes between light and dark.
		nativeTheme.on("updated", () => this.redrawIcons())
		if (isWindows) {
			this.initWindows()
		} else if (process.platform === "darwin" && this.production) {
			this.updates = new MacUpdates((message, onClick) =>
				this.showNotification(message, onClick),
			)
			this.updates.start()
		}
		ipcMain.on("chat", (_evt: IpcMainEvent, channel: number) =>
			this.openChat(channel),
		)
		ipcMain.on("preferences", (_evt: IpcMainEvent, prefs: preferences.Preferences) =>
			this.storePreferences(prefs),
		)

		// @ts-expect-error: only supported on macOS
		app.on("open-file", (_evt: IpcMainEvent, filename: string) =>
			this.openFile(filename),
		)
		app.on("will-quit", () => {
			globalShortcut.unregisterAll()
			menuBarPlaces.save()
		})
		app.on("activate", () => this.open())

		globalShortcut.register(TOGGLE_SHORTCUT, () => this.toggle())

		const prefs = await preferences.read()
		this.colorless = prefs.colorless === true
		if (prefs.menuBarButtons === false) {
			this.channelButtons = "hidden"
		} else if (isWindows && prefs.stripButtons) {
			this.channelButtons = "strip"
		} else {
			this.showChannelButtons()
		}
		this.notifySongs = prefs.notifySongs === true
		// On Windows the song is there unless it's switched off.
		this.menuBarSong = isWindows
			? prefs.menuBarSong !== false
			: prefs.menuBarSong === true
		this.songStripPlace = prefs.songStripPlace ?? null
		this.songAlign = prefs.songAlign === "left" ? "left" : "right"
		this.songShorten = prefs.songShorten === true
		this.tracklistCover = prefs.tracklistCover === true
		this.songCover = prefs.songCover === true
		await discogs.init()
		this.songStyle =
			prefs.songStyle === "micro" || prefs.songStyle === "line"
				? prefs.songStyle
				: "univers"

		if (process.platform === "darwin") {
			setTimeout(() => app.dock.hide(), 1500)
		}
		await this.liveTracks.init()
		await this.loadClient()

		// Windows tucks new tray icons away, so starting the app by hand shows
		// the window: otherwise nothing seems to happen.
		if (isWindows && !process.argv.includes(HIDDEN_FLAG)) {
			this.open()
		}
	}

	/** Whether the app is quitting, rather than just closing its window. */
	quitting = false

	/** What only Windows needs. */
	initWindows() {
		// Alt-F4 would destroy the window, and the player with it.
		app.on("before-quit", () => {
			this.quitting = true
		})
		this.window.on("close", (evt) => {
			if (!this.quitting) {
				evt.preventDefault()
				this.close()
			}
		})

		// Never seen, as the window has no frame, but its shortcuts work.
		Menu.setApplicationMenu(
			Menu.buildFromTemplate([
				{
					label: "NTS",
					submenu: [
						{
							label: "Reload",
							accelerator: "Control+R",
							click: () => this.reload(),
						},
						{ role: "quit", accelerator: "Control+Q" },
					],
				},
				{ role: "editMenu" },
			]),
		)

		// Starting the app again opens the one already running, with the
		// shortcut file it was given, if any.
		app.on("second-instance", (_evt, argv) => {
			const file = argv.slice(1).find((arg) => /\.(url|webloc)$/i.test(arg))
			if (file) {
				this.openFile(file)
			}
			this.open()
		})

		// Only the installed app can update, not one run while developing.
		if (this.production) {
			this.updates = new Updates({
				notify: (message, onClick) => this.showNotification(message, onClick),
				onRestart: () => {
					this.quitting = true
				},
			})
			this.updates.start()
		}

		// Tray icons are drawn for the display's exact scale.
		screen.on("display-metrics-changed", () => this.redrawIcons())
	}

	/** Draws the menu bar items again, for a new look or scale. */
	redrawIcons() {
		if (isWindows) {
			forgetTaskbarInk()
			this.updateChannelButtons()
			this.updateSongTray(this.currentSong)
		}
		this.updateIcon()
	}

	login() {
		this.window.webContents.send("login")
		this.open()
	}

	async loadClient() {
		if (this.production) {
			await loadURL(this.window)
			this.window.loadURL("app://-")
		} else {
			this.window.loadURL("http://localhost:5173")
		}
	}

	isOpen() {
		return this.window.isVisible()
	}

	/** When the window last closed, to tell a toggle click from a fresh one. */
	closedAt = 0

	/**
	 * Whether a click on a menu bar item should close the window. Clicking the
	 * menu bar takes focus from the window, which closes itself on blur just
	 * before the click arrives: that click was meant to close it too.
	 */
	clickCloses() {
		return this.isOpen() || Date.now() - this.closedAt < 400
	}

	close() {
		this.closedAt = Date.now()
		this.closeOnBlur = false
		this.window.webContents.send("close")
		setTimeout(() => this.window.hide(), 10)
		// Keep listening for songs while the now-playing extras need them.
		if (!this.wantsSongs()) {
			this.liveTracks.unsubscribe?.()
		}
	}

	/** Whether losing focus should close the window (it is open and settled). */
	closeOnBlur = false
	/** When a menu bar item was last pressed. */
	trayPressAt = 0

	/** Counts openings, so a late "drawn" reveals only the latest. */
	reveals = 0

	/** Whether the pointer is over one of our menu bar items. */
	overTray = false
	/** The menu bar item the window last opened under. */
	anchor: Tray | SongStrip | null = null
	/** Whether it answers to the logo, so that clicking that closes it. */
	fromLogo = false

	/** Notes a press on one of our menu bar items: see handleBlur. */
	pressTray() {
		this.trayPressAt = Date.now()
	}

	/**
	 * Follows the pointer and presses on a menu bar item, so that losing focus
	 * to it (with either button) doesn't close the window: see handleBlur.
	 */
	watchTray(tray: Tray) {
		tray.on("mouse-down", () => this.pressTray())
		tray.on("mouse-enter", () => {
			this.overTray = true
		})
		tray.on("mouse-leave", () => {
			this.overTray = false
		})
	}

	/**
	 * The window closes when it loses focus. Pressing one of our own menu bar
	 * items also takes focus, just before its click arrives, and that click may
	 * want the window to stay open (to scroll it), so wait a moment and keep it
	 * open if the press was ours: the click decides.
	 */
	handleBlur() {
		if (!this.closeOnBlur || this.window.webContents.isDevToolsOpened()) {
			return
		}
		setTimeout(() => {
			if (!this.isOpen()) {
				return
			}
			const overTray = isWindows
				? pointerOver([this.tray, this.channelTrays[1], this.channelTrays[2]])
				: this.overTray
			if (overTray || Date.now() - this.trayPressAt < 600) {
				this.window.focus()
				return
			}
			this.close()
		}, 150)
	}

	handlePlaying(_evt: IpcMainEvent, channel: 1 | 2 | string | null) {
		this.playing = channel
		if (channel === "mixtape") {
			this.mixtapeDisc = true
		}
		this.updateChannelButtons()
		this.updateIcon()
		this.syncSongs()
	}

	/** Whether anything outside the window shows songs (on Windows, the tooltip). */
	showsSongs() {
		return isWindows || this.notifySongs || this.menuBarSong
	}

	/** Whether the now-playing extras need live songs right now. */
	wantsSongs() {
		return this.showsSongs() && (this.playing === 1 || this.playing === 2)
	}

	/** The mixtape playing now, if one is. */
	playingMixtape() {
		return this.playing === "mixtape" ? (this.mixtapes.current ?? null) : null
	}

	/** Starts or stops listening for songs, then refreshes what's shown. */
	syncSongs() {
		if (this.wantsSongs()) {
			this.liveTracks.subscribe()
		} else if (!this.isOpen()) {
			this.liveTracks.unsubscribe?.()
		}
		// A mixtape's songs come from its own feed, followed only while it plays.
		const mixtape = this.playingMixtape()
		const follow = mixtape && this.showsSongs()
		void this.liveTracks.followMixtape(
			follow ? mixtapePathname(mixtape.stream) : null,
		)
		this.updateSong()
	}

	/** The playing live channel's current song, as "Artist – Title". */
	playingSong(): string | null {
		const track = this.playingTrack()
		if (!track) {
			return null
		}
		return track.artist ? `${track.artist} – ${track.title}` : track.title
	}

	/** The playing live channel's current song. */
	/**
	 * The latest song NTS recognised on the playing channel. It's stale when
	 * the newest entry is a blank one (NTS heard something it couldn't
	 * identify): nts.live drops its red dot then, and the song here fades.
	 */
	playingTrack(): { artist: string; title: string; stale: boolean } | null {
		const channel = this.playing
		// The same test nts.live uses for its red dot.
		const recognised = (track: LiveTrack) =>
			Boolean(track.title && track.artists?.length)
		const newestFirst = (tracks: LiveTrack[]) =>
			[...tracks].sort((a, b) => b.startTime.getTime() - a.startTime.getTime())

		// Mixtapes aren't live, so nothing here is "stale": either NTS has
		// identified what's playing now (the newest entry), or the menu bar
		// shows the mixtape's name instead.
		const mixtape = this.playingMixtape()
		if (mixtape) {
			const followed = this.liveTracks.mixtape
			if (followed?.pathname !== mixtapePathname(mixtape.stream)) {
				return null
			}
			const newest = newestFirst(followed.tracks)[0]
			if (!newest || !recognised(newest)) {
				return null
			}
			return { artist: newest.artists.join(", "), title: newest.title, stale: false }
		}

		if (channel !== 1 && channel !== 2) {
			return null
		}
		const tracks = this.liveTracks.previous[channel === 1 ? "stream1" : "stream2"]
		const sorted = newestFirst(tracks.filter((track) => track.stream === channel))
		const latest = sorted.find((track) => track.title)
		if (!latest) {
			return null
		}
		return {
			artist: latest.artists.join(", "),
			title: latest.title,
			stale: !recognised(sorted[0]),
		}
	}

	/** Shows the current song in the menu bar, and notifies when it changes. */
	updateSong() {
		const song = this.playingSong()
		const changed = song !== this.currentSong
		this.currentSong = song

		this.updateSongTray(song)

		if (changed && song && this.notifySongs) {
			new Notification({
				title: this.playingName(),
				body: song,
				silent: true,
			}).show()
		}
	}

	/**
	 * The song gets its own menu bar item, so it can be moved (⌘-drag) apart
	 * from the logo and the 1 and 2 buttons. It's there while the setting is on
	 * and a live channel plays; until the first song is known it shows the
	 * channel.
	 */
	/** What's playing, by name: "NTS 1", "NTS 2" or the mixtape's title. */
	playingName(): string {
		return this.playingMixtape()?.title ?? `NTS ${this.playing}`
	}

	/** Windows: the logo's tooltip says what's playing. */
	updateTooltip(song: string | null) {
		const live = this.playing === 1 || this.playing === 2 ? this.playing : null
		if (live === null && !this.playingMixtape()) {
			this.tray.setToolTip("NTS: click to open, right-click for the menu")
			return
		}
		const what = song ?? (live ? this.liveNames[live] : null)
		// Windows cuts tooltips off at 127 characters.
		this.tray.setToolTip(
			truncate(what ? `${this.playingName()}: ${what}` : this.playingName(), 127),
		)
	}

	/** The latest look for a cover, whether still going or done. */
	coverSearch: Promise<unknown> | null = null

	/**
	 * Looks up the cover of the song shown outside the window, and shows the
	 * song again once it's there.
	 */
	async updateCover() {
		const track =
			this.songCover && this.menuBarSong && this.playing !== "show"
				? this.playingTrack()
				: null
		const song = track ? songText(track) : null
		if (song === this.coverSong) {
			return
		}
		this.coverSong = song
		this.cover = null
		this.coverSearch = null
		if (!track) {
			return
		}
		const search = findCover(track)
		this.coverSearch = search
		const cover = await search
		if (cover && song === this.coverSong) {
			this.cover = cover
			this.updateSongTray(this.currentSong)
		}
	}

	/** Mac: puts the cover next to the song, or takes it away. */
	updateCoverTray(stale: boolean) {
		const { cover } = this
		if (!cover || !this.songTray) {
			this.coverPreview.hide()
			if (this.coverTray) {
				menuBarPlaces.remove("cover", this.coverTray)
			}
			this.coverTray = null
			return
		}
		if (!this.coverTray) {
			const tray = menuBarPlaces.add("cover", nativeImage.createEmpty())
			tray.setIgnoreDoubleClickEvents(true)
			this.watchTray(tray)
			tray.on("click", () => {
				this.coverPreview.hide()
				this.handleSongClick(tray)
			})
			tray.on("right-click", () => {
				this.coverPreview.hide()
				this.close()
				tray.popUpContextMenu(makeSongMenu(this))
			})
			tray.on("mouse-enter", () => {
				if (this.cover && !this.isOpen()) {
					this.coverPreview.show(this.cover, tray)
				}
			})
			tray.on("mouse-leave", () => this.coverPreview.hide())
			this.coverTray = tray
		}
		setTrayImage(this.coverTray, coverIcon(cover, stale))
	}

	updateSongTray(song: string | null) {
		void this.updateCover()
		if (isWindows) {
			this.updateTooltip(song)
			this.updateSongStrip()
			return
		}
		const mixtape = this.playingMixtape()
		const show =
			this.menuBarSong &&
			(this.playing === 1 || this.playing === 2 || mixtape !== null)
		if (!show) {
			if (this.songTray) {
				menuBarPlaces.remove("song", this.songTray)
			}
			this.songTray = null
			this.updateCoverTray(false)
			return
		}
		if (!this.songTray) {
			const tray = menuBarPlaces.add("song", nativeImage.createEmpty())
			tray.setIgnoreDoubleClickEvents(true)
			this.watchTray(tray)
			tray.on("click", () => this.handleSongClick(tray))
			tray.on("right-click", () => {
				this.close()
				tray.popUpContextMenu(makeSongMenu(this))
			})
			this.songTray = tray
		}
		const track = this.playingTrack()
		const stale = track?.stale ?? false
		this.updateCoverTray(stale)
		if (mixtape) {
			// The mixtape's track when NTS has one, otherwise "Infinite
			// Mixtapes" over the mixtape's name. Its icon is on the logo.
			const lines: [string, string] = track
				? [track.artist || mixtape.title, track.title]
				: ["Infinite Mixtapes", mixtape.title]
			this.songTray.setToolTip(
				track
					? `${mixtape.title}: click to show the mixtape, right-click for options`
					: `${mixtape.title}, no track identified yet: click to show the mixtape`,
			)
			void this.drawSong(lines)
			return
		}
		const lines: [string, string] = track
			? [track.artist || `NTS ${this.playing}`, track.title]
			: [`NTS ${this.playing}`, "Now playing"]
		this.songTray.setToolTip(
			stale
				? "Last song recognised, maybe not the one playing now: click for the tracklist, right-click for options"
				: "Now playing: click for the tracklist, right-click for options",
		)
		void this.drawSong(lines, stale)
	}

	/**
	 * A click on the song. Open, the window scrolls to the tracklist, or closes
	 * if it is already there (it knows which). Closed, it opens on the tracklist.
	 */
	handleSongClick(song: Tray | SongStrip) {
		if (
			this.isOpen() &&
			(this.playing === 1 || this.playing === 2 || this.playing === "mixtape")
		) {
			// The window answers to the song again, so the logo scrolls
			// back up from the tracklist rather than closing.
			this.anchor = song
			this.fromLogo = false
			this.window.webContents.send("song-click", this.playing)
		} else if (this.clickCloses()) {
			this.close()
		} else {
			this.showSongTracklist()
		}
	}

	/** Windows: shows the song over the tray, while something plays. */
	updateSongStrip() {
		const mixtape = this.playingMixtape()
		const live = this.playing === 1 || this.playing === 2 ? this.playing : null
		const hasSong = this.menuBarSong && (live !== null || mixtape !== null)
		const hasButtons = this.channelButtons === "strip"
		if (!hasSong) {
			// So that a song still being drawn doesn't bring it back.
			this.songDrawing++
		}
		if (!hasSong && !hasButtons) {
			this.songStrip?.destroy()
			this.songStrip = null
			return
		}
		if (!this.songStrip) {
			const strip: SongStrip = new SongStrip(this.tray, this.songStripPlace, {
				onClick: (button) =>
					button
						? this.clickStripButton(button, strip)
						: this.handleSongClick(strip),
				onTurn: (by) => this.turnMixtape(by),
				onMenu: (button) => {
					if (button) {
						this.rightClickStripButton(button, strip)
						return
					}
					this.close()
					// From the tray, so that clicking elsewhere closes the menu:
					// the strip can't take the focus that needs.
					this.tray.popUpContextMenu(makeSongMenu(this))
				},
				onMoved: (place) => void this.setSongStripPlace(place),
				onShift: (dy) => {
					// The window is next to the strip: keep it there.
					if (
						this.isOpen() &&
						(this.anchor === strip || this.overStrip(strip, dy))
					) {
						this.stopSlide()
						const at = this.window.getBounds()
						this.window.setBounds({ ...at, ...WINDOW_SIZE, y: at.y + dy })
					}
				},
				onResize: () => this.followStrip(),
			})
			this.songStrip = strip
		}
		void this.songStrip.setButtons(hasButtons ? this.stripButtons() : null)
		if (!hasSong) {
			void this.songStrip.hideSong()
			return
		}
		const track = this.playingTrack()
		const name = this.playingName()
		// Without a track (there are none until you log in), the show's name.
		const lines: [string, string] = track
			? [track.artist || name, track.title]
			: mixtape
				? ["Infinite Mixtapes", name]
				: [name, (live && this.liveNames[live]) || "Now playing"]
		void this.drawSong(lines, track?.stale)
	}

	/** Windows: how the buttons below the song look now. */
	stripButtons(): StripButtons {
		const live = (channel: Live) => {
			const playing = this.playing === channel
			return {
				image: channelImage(channel, playing, this.colorless).toDataURL(),
				color: null,
				playing,
				colorless: this.colorless,
				title: channelHint(channel, playing),
			}
		}
		return { 1: live(1), 2: live(2), logo: this.stripLogo() }
	}

	/** The NTS logo, or the mixtape's disc in its place: see mixtapeDisc. */
	stripLogo(): StripButtons["logo"] {
		const { dial } = this.mixtapes
		if (!this.mixtapeDisc || !dial) {
			return {
				image: logoImage().toDataURL(),
				color: null,
				playing: false,
				title:
					"NTS: click to open, right-click for the menu, scroll for the mixtapes",
			}
		}
		const playing = this.playing === "mixtape"
		const hint = playing
			? "click to open, right-click to stop"
			: "click to play, right-click for the logo"
		return {
			image: dial.icon,
			color: this.colorless ? "white" : dial.color,
			playing,
			colorless: this.colorless,
			title: `${dial.title}: ${hint}, scroll to change`,
			disc: true,
		}
	}

	/** The same as the buttons in the tray and the Mac's menu bar. */
	clickStripButton(button: StripButton, strip: SongStrip) {
		if (button === "logo") {
			this.clickLogo(strip)
		} else {
			this.clickChannel(button === "1" ? 1 : 2)
		}
	}

	rightClickStripButton(button: StripButton, strip: SongStrip) {
		if (button === "logo") {
			this.rightClickLogo(strip)
		} else {
			this.rightClickChannel(button === "1" ? 1 : 2)
		}
	}

	/** Turning the dial from the logo puts the mixtape on it right away. */
	turnMixtape(by: number) {
		if (this.mixtapes.list.length === 0) {
			return
		}
		this.mixtapeDisc = true
		this.updateIcon()
		this.window.webContents.send("turn-mixtape", by)
	}

	/** Whether this logo is the one that carries the mixtape's disc. */
	hasDisc(logo: Tray | SongStrip): boolean {
		const inStrip = this.channelButtons === "strip"
		return this.mixtapeDisc && (logo === this.tray) !== inStrip
	}

	/**
	 * Opened from the logo, a click closes the window. Opened from 1, 2 or the
	 * song, it stays open, so the click scrolls or nudges instead.
	 */
	clickLogo(logo: Tray | SongStrip) {
		// The mixtape's disc is still on the logo but something else is
		// playing (or nothing): go back to the mixtape.
		if (this.hasDisc(logo) && this.playing !== "mixtape" && this.mixtapes.selected) {
			this.window.webContents.send("play-mixtape", this.mixtapes.selected)
			return
		}
		if (this.isOpen() && !this.fromLogo) {
			// Opened from 1, 2 or the song: the window scrolls back up from
			// a tracklist, or nudges if it is on the photo already.
			this.window.webContents.send("logo-click")
		} else if (this.clickCloses()) {
			this.close()
		} else {
			this.open(logo, true)
		}
	}

	/**
	 * With a mixtape's disc on the logo, a right-click takes it off (and stops
	 * the mixtape if it's playing); otherwise it opens the menu.
	 */
	rightClickLogo(logo: Tray | SongStrip) {
		if (!this.hasDisc(logo)) {
			void this.openMenu()
			return
		}
		if (this.playing === "mixtape") {
			this.window.webContents.send("play-mixtape", null)
		}
		this.mixtapeDisc = false
		this.updateIcon()
	}

	/** Windows: where the window goes when opened from here, clear of the strip. */
	windowPlace(tray: Tray | SongStrip): Rectangle {
		const strip = this.songStrip
		const song = strip && {
			getBounds: () => strip.reserved(),
		}
		return windowPlace(song && tray === strip ? song : tray, WINDOW_SIZE, song)
	}

	/**
	 * Whether the open window sat above the strip, rather than elsewhere,
	 * before the strip moved by this much.
	 */
	overStrip(strip: SongStrip, moved = 0): boolean {
		const w = this.window.getBounds()
		const s = strip.getBounds()
		const top = s.y - moved
		return w.x < s.x + s.width && w.x + w.width > s.x && w.y + w.height <= top
	}

	slide: ReturnType<typeof setInterval> | null = null

	stopSlide() {
		if (this.slide) {
			clearInterval(this.slide)
			this.slide = null
		}
	}

	/**
	 * A song came over the buttons, or went: the open window moves up to make
	 * room, or back down to close the gap.
	 */
	followStrip() {
		if (!this.isOpen() || !this.anchor) {
			return
		}
		this.stopSlide()
		const from = this.window.getBounds()
		const to = this.windowPlace(this.anchor).y
		if (to === from.y) {
			return
		}
		const start = Date.now()
		this.slide = setInterval(() => {
			const t = Math.min(1, (Date.now() - start) / 160)
			const y = Math.round(from.y + (to - from.y) * (1 - (1 - t) ** 3))
			this.window.setBounds({ ...from, ...WINDOW_SIZE, y })
			if (t === 1) {
				this.stopSlide()
			}
		}, 10)
	}

	async setSongStripPlace(place: StripPlace | null) {
		this.songStripPlace = place
		await this.storePreferences({ songStripPlace: place ?? undefined })
		await this.syncPreferences()
	}

	// Each drawing gets a number, so a slow one can't replace a newer song.
	songDrawing = 0

	/**
	 * Draws the song as two lines of small text (artist over title) for the
	 * menu bar. A menu bar item's own text is a single line, so this uses an
	 * image, drawn on a canvas in the (hidden) window.
	 */
	async drawSong(lines: [string, string], stale = false) {
		const drawing = ++this.songDrawing
		if (isWindows) {
			await this.drawSongStrip(lines, stale, drawing)
			return
		}
		const url: string = await this.window.webContents.executeJavaScript(
			`(${drawSongLines.toString()})(${JSON.stringify(lines)}, ${JSON.stringify(this.songAlign)}, ${!this.songShorten}, ${JSON.stringify(this.songStyle)}, ${stale})`,
		)
		if (drawing !== this.songDrawing || !this.songTray) {
			return
		}
		const image = nativeImage.createEmpty()
		image.addRepresentation({ scaleFactor: 2, dataURL: url })
		image.setTemplateImage(true)
		setTrayImage(this.songTray, image)
	}

	async drawSongStrip(lines: [string, string], stale: boolean, drawing: number) {
		const display = screen.getPrimaryDisplay()
		// A little larger than in the Mac's menu bar, which is sized for retina.
		const zoom = 1.25
		const scale = display.scaleFactor * zoom
		const limit = Math.round(display.workArea.width / 3 / zoom)
		const url: string = await this.window.webContents.executeJavaScript(
			`(${drawSongLines.toString()})(${JSON.stringify(lines)}, ${JSON.stringify(this.songAlign)}, ${!this.songShorten}, ${JSON.stringify(this.songStyle)}, ${stale}, "white", ${scale}, ${limit})`,
		)
		if (drawing !== this.songDrawing) {
			return
		}
		// Covers are mostly found in a moment: wait that long, so that the song
		// and its cover come in together rather than one after the other.
		if (!this.cover && this.coverSearch) {
			const wait = new Promise((resolve) => setTimeout(resolve, COVER_WAIT_MS))
			await Promise.race([this.coverSearch, wait])
			// With the cover there, the song is drawn anew.
			if (drawing !== this.songDrawing) {
				return
			}
		}
		const { width, height } = nativeImage.createFromDataURL(url).getSize()
		await this.songStrip?.showSong(
			url,
			{ width: width / display.scaleFactor, height: height / display.scaleFactor },
			`${lines[0]} – ${lines[1]}`,
			this.cover,
			stale,
		)
	}

	async setNotifySongs(on: boolean) {
		this.notifySongs = on
		this.syncSongs()
		await this.storePreferences({ notifySongs: on })
		await this.syncPreferences()
	}

	/** Opens the window, under the song, on the playing channel's tracklist. */
	showSongTracklist() {
		if (this.playing === "mixtape") {
			// A mixtape has no tracklist: open on its card.
			this.window.webContents.send("show-channel", "mixtape")
		} else if (this.playing === 1 || this.playing === 2) {
			this.window.webContents.send("show-tracklist", this.playing)
		} else {
			return
		}
		if (!this.isOpen()) {
			this.open(this.songStrip ?? this.songTray ?? this.tray)
		}
	}

	/** Opens the window on the help screen. */
	showHelp() {
		this.window.webContents.send("show-help")
		if (!this.isOpen()) {
			this.open()
		}
	}

	/** Turns opening at login on or off, and says so if macOS needs an OK. */
	async setOpenAtLogin(on: boolean) {
		if (setOpenAtLogin(on) !== "requires-approval") {
			return
		}
		const { response } = await dialog.showMessageBox({
			message: "Allow NTS Sidekick to open at login",
			detail:
				"macOS needs your OK first: switch on NTS Sidekick in System Settings ▸ General ▸ Login Items.",
			buttons: ["Open Login Items", "Later"],
			defaultId: 0,
		})
		if (response === 0) {
			shell.openExternal(
				"x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
			)
		}
	}

	async setTracklistCover(on: boolean) {
		this.tracklistCover = on
		await this.storePreferences({ tracklistCover: on })
		await this.syncPreferences()
	}

	async setSongCover(on: boolean) {
		this.songCover = on
		this.updateSong()
		await this.storePreferences({ songCover: on })
		await this.syncPreferences()
	}

	/** Adds the Discogs token on the clipboard, to find more covers. */
	async addDiscogsToken() {
		const added = await discogs
			.setToken(clipboard.readText().trim())
			.catch(() => false)
		if (!added) {
			this.showNotification(
				"That doesn't look like a Discogs token. Click here to get one, copy it and try again.",
				() => this.openDiscogsTokens(),
			)
			return
		}
		this.showNotification("Discogs is now used to find covers too.")
		this.retryCovers()
	}

	async removeDiscogsToken() {
		await discogs.removeToken()
		this.retryCovers()
	}

	retryCovers() {
		forgetCovers()
		this.coverSong = null
		this.updateSong()
	}

	openDiscogsTokens() {
		shell.openExternal("https://www.discogs.com/settings/developers")
	}

	async setSongStyle(style: SongStyle) {
		this.songStyle = style
		this.updateSong()
		await this.storePreferences({ songStyle: style })
		await this.syncPreferences()
	}

	async setColorless(on: boolean) {
		this.colorless = on
		this.updateChannelButtons()
		this.updateIcon()
		await this.storePreferences({ colorless: on })
		await this.syncPreferences()
	}

	async setSongShorten(on: boolean) {
		this.songShorten = on
		this.updateSong()
		await this.storePreferences({ songShorten: on })
		await this.syncPreferences()
	}

	async setSongAlign(align: "left" | "right") {
		this.songAlign = align
		this.updateSong()
		await this.storePreferences({ songAlign: align })
		await this.syncPreferences()
	}

	async setMenuBarSong(on: boolean) {
		this.menuBarSong = on
		this.syncSongs()
		await this.storePreferences({ menuBarSong: on })
		await this.syncPreferences()
	}

	/**
	 * Whether the logo carries the mixtape's disc. It goes on when a mixtape
	 * plays and stays (without its colour) while 1 or 2 plays, until a
	 * right-click on the logo takes it off.
	 */
	mixtapeDisc = false

	// Each drawing of the logo gets a number, so a slow mixtape badge can't
	// replace a newer logo.
	iconDrawing = 0

	updateIcon() {
		const drawing = ++this.iconDrawing
		if (this.channelButtons === "strip") {
			// The logo below the song has the disc: this one keeps to the menu.
			void this.songStrip?.setButtons(this.stripButtons())
			setTrayImage(this.tray, makeIcon())
			return
		}
		// A mixtape gets its disc on the logo: there is no button for it. In
		// its colour while it plays, outlined like the 1 and 2 buttons when not.
		const mixtape = this.mixtapeDisc ? this.mixtapes.current : null
		if (mixtape) {
			void this.drawMixtapeBadge(mixtape, this.playing === "mixtape", drawing)
			return
		}
		// With the 1 and 2 buttons in the menu bar, the logo stays plain. Without
		// them, it gets the channel badge so you can still see what's playing.
		const showBadge =
			this.channelButtons === "hidden" && (this.playing === 1 || this.playing === 2)
		setTrayImage(
			this.tray,
			showBadge
				? isWindows
					? // No room for a badge: the red 1 or 2 takes the logo's place.
						channelIcon(this.playing === 1 ? 1 : 2, true, this.colorless)
					: makeBadgeIcon(this.playing === 1 ? menubarBadgeOne : menubarBadgeTwo)
				: makeIcon(),
		)
	}

	/**
	 * The NTS logo with the playing mixtape's disc before the N: its icon in
	 * white on a disc of its card's colour (see drawLogoBadge). A coloured
	 * image can't be a template image (macOS inks those itself), so the
	 * letters are drawn in the menu bar's own ink, black or white. Without
	 * colour it is one, so it always matches the rest of the menu bar.
	 */
	async drawMixtapeBadge(
		mixtape: { icon: string; color: string },
		playing: boolean,
		drawing: number,
	) {
		const color = playing && !this.colorless ? mixtape.color : null
		const ink = isWindows
			? taskbarInk()
			: color && nativeTheme.shouldUseDarkColors
				? "white"
				: "black"
		const logo = logoAlpha()
		let url: string | null = null
		try {
			url = await this.window.webContents.executeJavaScript(
				`(${drawLogoBadge.toString()})(${JSON.stringify(logo)}, ${JSON.stringify(mixtape.icon)}, ${JSON.stringify(color)}, ${JSON.stringify(ink)}, ${playing})`,
			)
		} catch {
			// Couldn't draw it: the plain logo below.
		}
		if (drawing !== this.iconDrawing) {
			return
		}
		if (!url) {
			setTrayImage(this.tray, makeIcon())
			return
		}
		if (isWindows) {
			// A tray icon only has room for the disc: leave the letters off.
			const disc = nativeImage
				.createFromDataURL(url)
				.crop({ x: 0, y: 3, width: 38, height: 38 })
			setTrayImage(this.tray, trayIcon(disc, null))
			return
		}
		const image = nativeImage.createEmpty()
		image.addRepresentation({ scaleFactor: 2, dataURL: url })
		image.setTemplateImage(color === null)
		setTrayImage(this.tray, image)
	}

	/** Opens the window under a menu bar item (the NTS logo by default). */
	open(tray: Tray | SongStrip = this.tray, fromLogo = tray === this.tray) {
		this.anchor = tray
		this.fromLogo = fromLogo
		this.window.webContents.send("open")

		if (isWindows) {
			this.stopSlide()
			this.window.setBounds(this.windowPlace(tray))
		} else {
			const trayPos = tray.getBounds()
			const windowPos = this.window.getBounds()

			const yScale = process.platform === "darwin" ? 1 : 10
			const x = Math.round(trayPos.x + trayPos.width / 2 - windowPos.width / 2)
			const y = Math.round(trayPos.y + trayPos.height * yScale)

			this.window.setPosition(x, y + 8, false)
		}

		// A hidden window doesn't redraw, so on showing, macOS would briefly
		// put up the last frame it drew (an old card or scroll position). Show
		// it see-through, and reveal it once the page has drawn its new state,
		// or after a moment at the latest.
		const reveal = ++this.reveals
		const done = () => {
			if (reveal === this.reveals) {
				this.window.setOpacity(1)
			}
		}
		this.window.setOpacity(0)
		ipcMain.once("drawn", done)
		setTimeout(() => {
			ipcMain.removeListener("drawn", done)
			done()
		}, 150)
		this.window.show()
		this.window.focus()
		this.liveTracks.subscribe()
		this.liveTracks.sync()

		setTimeout(() => {
			this.closeOnBlur = true
		}, 300)
	}

	async syncPreferences() {
		const prefs = await preferences.read()
		this.window.webContents.send("preferences", prefs)
		this.window.webContents.send("preferences", prefs)
		this.window.webContents.send("preferences", prefs)
	}

	toggle() {
		if (this.isOpen()) {
			this.close()
		} else {
			this.open()
		}
	}

	reload() {
		this.window.reload()
		this.liveTracks.subscribe()
	}

	async openMenu(tray: Tray = this.tray) {
		this.close()
		const menu = await makeMenu(this)
		tray.popUpContextMenu(menu)
	}

	/** Starts a live channel, or stops it when it is already playing. */
	playChannel(channel: Live) {
		this.window.webContents.send("play-channel", channel)
	}

	/** Opens the window, under that channel's menu bar button, on its card. */
	showChannel(channel: Live) {
		this.window.webContents.send("show-channel", channel)
		const tray = this.channelTrays[channel]
		if (!this.isOpen()) {
			this.open(tray ?? this.songStrip ?? this.tray)
		}
	}

	/** A click on a channel's button plays it, or stops it while it's red. */
	clickChannel(channel: Live) {
		this.playChannel(channel)
	}

	/** A right-click brings the channel up, playing or not, or puts it away. */
	rightClickChannel(channel: Live) {
		if (this.isOpen()) {
			// The window goes to the channel's photo, or closes if it is already
			// there (it knows which).
			this.window.webContents.send("channel-click", channel)
		} else if (this.clickCloses()) {
			this.close()
		} else {
			this.showChannel(channel)
		}
	}

	showChannelButtons() {
		// macOS adds each new menu bar item to the left of the others, so make 2
		// first: the menu bar then reads "1 2 NTS".
		for (const channel of [2, 1] as const) {
			if (this.channelTrays[channel]) {
				continue
			}
			const tray = menuBarPlaces.add(
				`${channel}`,
				channelIcon(channel, false, this.colorless),
			)
			setTrayImage(tray, channelIcon(channel, false, this.colorless))
			tray.setIgnoreDoubleClickEvents(true)
			this.watchTray(tray)
			tray.on("click", () => this.clickChannel(channel))
			tray.on("right-click", () => this.rightClickChannel(channel))
			this.channelTrays[channel] = tray
		}
		this.updateChannelButtons()
	}

	hideChannelButtons() {
		for (const channel of [1, 2] as const) {
			const tray = this.channelTrays[channel]
			if (tray) {
				menuBarPlaces.remove(`${channel}`, tray)
			}
			delete this.channelTrays[channel]
		}
	}

	updateChannelButtons() {
		for (const channel of [1, 2] as const) {
			const tray = this.channelTrays[channel]
			const playing = this.playing === channel
			if (tray) {
				setTrayImage(tray, channelIcon(channel, playing, this.colorless))
			}
			// What a click does depends on whether it plays.
			tray?.setToolTip(channelHint(channel, playing))
		}
	}

	async setChannelButtons(where: ChannelButtons) {
		this.channelButtons = where
		if (where === "tray") {
			this.showChannelButtons()
		} else {
			this.hideChannelButtons()
		}
		this.updateIcon()
		this.updateSongTray(this.currentSong)
		await this.storePreferences({
			menuBarButtons: where !== "hidden",
			stripButtons: where === "strip",
		})
		// The window keeps its own copy of the preferences: keep it current so it
		// doesn't write the old value back.
		await this.syncPreferences()
	}

	playMixtape(alias: string | null) {
		this.window.webContents.send("play-mixtape", alias)
	}

	async openFile(filename: string) {
		// What dragging a link out of a browser makes on Windows.
		if (isWindows && /\.url$/i.test(filename)) {
			const url = shortcutURL(readFileSync(filename, "utf-8"))
			this.openURL(url ?? "")
			return
		}

		if (!filename.endsWith(".webloc")) {
			this.evts.emit(
				"error",
				`NTS Sidekick can only open ${isWindows ? ".url and " : ""}.webloc files`,
			)
			return
		}

		const content = await bplist.parseFile(filename)
		const url = content[0].URL
		app.addRecentDocument(filename)
		this.openURL(url)
	}

	async openURL(url: string) {
		if (!url.startsWith("https://www.nts.live/shows/")) {
			this.evts.emit("error", "Please use a valid NTS show URL")
			return
		}

		const data = await show(url)
		history.add({ name: data.name, url })
		this.window.webContents.send("open-show", data)
	}

	async browse() {
		const { filePaths, canceled } = await dialog.showOpenDialog({
			message: "Select a link to an archive show",
			properties: ["openFile"],
			filters: [
				{ name: "links", extensions: isWindows ? ["url", "webloc"] : ["webloc"] },
			],
		})

		if (canceled) {
			return
		}

		this.openFile(filePaths[0])
	}

	/** The last one that does something when clicked: kept, or it stops working. */
	clickable: Notification | null = null

	showNotification(message: string, onClick?: () => void) {
		const notification = new Notification({
			body: message,
			silent: true,
		})
		if (onClick) {
			notification.on("click", onClick)
			this.clickable?.close()
			this.clickable = notification
		}
		notification.show()
	}

	openAbout() {
		shell.openExternal("https://github.com/ilovemygirlsmind/nts-sidekick")
	}

	// Opens a search for a track. NTS tracklists only have artist and title text,
	// so a search is the most reliable way to land on the song.
	searchTrack(search: TrackSearch) {
		const query = encodeURIComponent(`${search.artist} ${search.title}`.trim())
		if (!query) {
			return
		}

		if (search.service === "spotify") {
			// Use the Spotify app when it is installed, the web player otherwise.
			const hasApp = app.getApplicationNameForProtocol("spotify://") !== ""
			shell.openExternal(
				hasApp
					? `spotify:search:${query}`
					: `https://open.spotify.com/search/${query}`,
			)
			return
		}

		if (search.service === "lyrics") {
			// Straight to the top Genius result: DuckDuckGo's "\\" goes to
			// its first result. (Genius's own search can't be asked from the
			// app: it turns away anything that isn't a browser.) Remaster
			// notes only get in the way of finding the lyrics.
			const title = search.title
				.replace(/\s*[([][^)\]]*remaster[^)\]]*[)\]]/gi, "")
				.trim()
			const lyrics = encodeURIComponent(
				`\\site:genius.com ${search.artist} ${title} lyrics`,
			)
			shell.openExternal(`https://duckduckgo.com/?q=${lyrics}`)
			return
		}

		if (search.service === "discogs") {
			shell.openExternal(`https://www.discogs.com/search/?q=${query}&type=all`)
			return
		}

		if (search.service === "apple-music") {
			shell.openExternal(`https://music.apple.com/search?term=${query}`)
			return
		}

		if (search.service === "youtube-music") {
			shell.openExternal(`https://music.youtube.com/search?q=${query}`)
			return
		}

		if (search.service === "soundcloud") {
			shell.openExternal(`https://soundcloud.com/search/sounds?q=${query}`)
			return
		}

		if (search.service === "whosampled") {
			shell.openExternal(`https://www.whosampled.com/search/?q=${query}`)
			return
		}

		if (search.service === "bandcamp") {
			// Bandcamp's search, narrowed to tracks.
			shell.openExternal(`https://bandcamp.com/search?q=${query}&item_type=t`)
			return
		}

		shell.openExternal(`https://www.youtube.com/results?search_query=${query}`)
	}

	openTracklist(channel: number | string) {
		shell.openExternal(`https://www.nts.live/live-tracklist/${channel}`)
	}

	openMyNTS() {
		shell.openExternal("https://www.nts.live/my-nts/favourites/shows")
	}

	openExplore() {
		shell.openExternal("https://www.nts.live/explore")
	}

	openChat(channel: number) {
		if (channel === 1) {
			shell.openExternal(
				"https://discord.com/channels/909834111592591421/933364043459227708",
			)
		} else {
			shell.openExternal(
				"https://discord.com/channels/909834111592591421/935528991501209600",
			)
		}
	}

	openShop() {
		shell.openExternal("https://shop.nts.live")
	}

	openSchedule() {
		shell.openExternal("https://www.nts.live/schedule")
	}

	async storePreferences(prefs: Partial<preferences.Preferences>) {
		const old = await preferences.read()
		await preferences.write({
			...old,
			...prefs,
		})
	}
}

function makeWindow(): BrowserWindow {
	// Initialise window
	const window = new BrowserWindow({
		...WINDOW_SIZE,
		show: false,
		// It lives in the tray, not among the open windows.
		skipTaskbar: isWindows,
		backgroundColor: isWindows ? "#000000" : undefined,
		frame: false,
		resizable: false,
		alwaysOnTop: true,
		paintWhenInitiallyHidden: true,
		webPreferences: {
			backgroundThrottling: false,
			webSecurity: true,
			nodeIntegration: false,
			contextIsolation: true,
			sandbox: true,
			preload: path.resolve(__dirname, "preload.js"),
		},
	})

	// On Windows, "floating" can end up under other windows: see SongStrip.raise.
	window.setAlwaysOnTop(true, isWindows ? "pop-up-menu" : "floating")
	window.setVisibleOnAllWorkspaces(true)
	window.fullScreenable = false

	return window
}

/** The NTS letters, in black, without the space around them. */
function logoImage(): NativeImage {
	return nativeImage
		.createFromPath(path.resolve(__dirname, menubar))
		.crop({ x: 40, y: 53, width: 224, height: 192 })
}

/** The plain NTS logo, trimmed to the letters so they sit centred. */
function makeIcon(): NativeImage {
	if (isWindows) {
		return trayIcon(logoImage(), taskbarInk())
	}
	return trimmedIcon(menubar, { x: 34, y: 47, width: 236, height: 204 }, 17)
}

/** The NTS logo with a channel badge in its bottom right corner. */
/** The NTS logo with a channel badge, drawn by logos/channel-icons.cjs. */
function makeBadgeIcon(filename: string): NativeImage {
	const icon = nativeImage.createEmpty()
	icon.addRepresentation({
		scaleFactor: 2,
		buffer: readFileSync(path.resolve(__dirname, filename)),
	})
	icon.setTemplateImage(true)
	return icon
}

function trimmedIcon(
	filename: string,
	crop: { x: number; y: number; width: number; height: number },
	height: number,
): NativeImage {
	const original = nativeImage
		.createFromPath(path.resolve(__dirname, filename))
		.crop(crop)
	const size = original.getSize()
	const ratio = size.width / size.height
	const icon = original.resize({
		height,
		width: Math.round(height * ratio * 10) / 10,
	})
	icon.setTemplateImage(true)
	return icon
}

/**
 * The menu bar's channel buttons (drawn by logos/channel-icons.cjs at 2x). The
 * stopped icon is a template image that follows the menu bar's light or dark
 * look. The playing one is red, or colorless: a solid template image.
 */
/** What a click and a right-click on a channel's button do now. */
function channelHint(channel: Live, playing: boolean): string {
	return playing
		? `NTS ${channel}: click to stop, right-click to show`
		: `NTS ${channel}: click to play, right-click to show`
}

function channelFile(channel: Live, playing: boolean, colorless: boolean): string {
	const files = {
		1: [channelOne, channelOnePlaying, channelOneSolid],
		2: [channelTwo, channelTwoPlaying, channelTwoSolid],
	}
	const look = playing ? (colorless ? 2 : 1) : 0
	return path.resolve(__dirname, files[channel][look])
}

/** A channel's button as it was drawn: in black, or red while it plays. */
function channelImage(
	channel: Live,
	playing: boolean,
	colorless: boolean,
): NativeImage {
	return nativeImage.createFromPath(channelFile(channel, playing, colorless))
}

function channelIcon(
	channel: Live,
	playing: boolean,
	colorless: boolean,
): NativeImage {
	const red = playing && !colorless
	if (isWindows) {
		const image = channelImage(channel, playing, colorless)
		return trayIcon(image, red ? null : taskbarInk())
	}
	const icon = nativeImage.createEmpty()
	icon.addRepresentation({
		scaleFactor: 2,
		buffer: readFileSync(channelFile(channel, playing, colorless)),
	})
	icon.setTemplateImage(!red)
	return icon
}

/**
 * The NTS letters at 17pt (2x), as their alpha only, for drawLogoBadge: the
 * window's content security policy doesn't let it load the logo as an image.
 */
let logoCoverage: { width: number; height: number; alpha: string } | null = null
function logoAlpha() {
	if (!logoCoverage) {
		const height = 34
		const crop = { x: 34, y: 47, width: 236, height: 204 }
		const width = Math.round((height * crop.width) / crop.height)
		const bitmap = nativeImage
			.createFromPath(path.resolve(__dirname, menubar))
			.crop(crop)
			.resize({ width, height, quality: "best" })
			.toBitmap()
		const alpha = Buffer.alloc(width * height)
		for (let i = 0; i < alpha.length; i++) {
			alpha[i] = bitmap[i * 4 + 3]
		}
		logoCoverage = { width, height, alpha: alpha.toString("base64") }
	}
	return logoCoverage
}

/**
 * Runs in the window: the NTS logo with a disc before the N, the size of the
 * 1 and 2 buttons, at 2x, as a PNG data URL. The disc is the mixtape's colour
 * with its icon in white, and a gap is cut out of the N around it. The letters are in
 * the given ink. A colour too close to the menu bar's own (like Labyrinth's
 * near black in dark mode) gets a thin ring in the ink. Without a colour, the
 * disc is solid ink with the icon cut out while it plays, and an outline when not.
 */
async function drawLogoBadge(
	logo: { width: number; height: number; alpha: string },
	icon: string,
	color: string | null,
	ink: string,
	playing: boolean,
): Promise<string> {
	let iconImage: HTMLImageElement | null = null
	try {
		const img = new Image()
		img.crossOrigin = "anonymous"
		img.src = icon
		await img.decode()
		iconImage = img
	} catch {
		// No icon then: just the coloured circle.
	}

	// In pixels at 2x: a disc as wide as the 1 and 2 buttons' outlines
	// (18.8pt, logos/channel-icons.cjs), with a 1.5pt gap cut around it that
	// reaches 2pt into the N.
	const H = 44
	const lh = logo.height
	const lw = logo.width
	const disc = 18.8
	const cut = disc + 3
	const cx = 19
	const cy = H / 2
	const lx = Math.round(cx + cut - 4)
	const W = lx + lw
	const top = (H - lh) / 2

	const canvas = document.createElement("canvas")
	canvas.width = W
	canvas.height = H
	const ctx = canvas.getContext("2d") as CanvasRenderingContext2D
	// The icon in one colour, 26px (13pt) in the middle of the disc.
	const drawIcon = (fill: string) => {
		if (!iconImage) {
			return
		}
		const size = 26
		const g = document.createElement("canvas")
		g.width = size
		g.height = size
		const gx = g.getContext("2d") as CanvasRenderingContext2D
		gx.drawImage(iconImage, 0, 0, size, size)
		gx.globalCompositeOperation = "source-in"
		gx.fillStyle = fill
		gx.fillRect(0, 0, size, size)
		ctx.drawImage(g, cx - size / 2, cy - size / 2)
	}
	// The letters, inked: only their coverage comes over from the logo.
	const coverage = atob(logo.alpha)
	const pixels = ctx.createImageData(lw, lh)
	for (let i = 0; i < lw * lh; i++) {
		pixels.data[i * 4 + 3] = coverage.charCodeAt(i)
	}
	ctx.putImageData(pixels, lx, top)
	ctx.globalCompositeOperation = "source-in"
	ctx.fillStyle = ink
	ctx.fillRect(0, 0, W, H)
	// Clear room for the disc, then draw it.
	ctx.globalCompositeOperation = "destination-out"
	ctx.beginPath()
	ctx.arc(cx, cy, cut, 0, Math.PI * 2)
	ctx.fill()
	ctx.globalCompositeOperation = "source-over"
	if (color === null && playing) {
		ctx.fillStyle = ink
		ctx.beginPath()
		ctx.arc(cx, cy, disc, 0, Math.PI * 2)
		ctx.fill()
		ctx.globalCompositeOperation = "destination-out"
		drawIcon(ink)
		return canvas.toDataURL("image/png")
	}
	if (color === null) {
		// Not playing: an outline in the ink with the icon in the ink, like
		// the 1 and 2 buttons when they're off.
		ctx.strokeStyle = ink
		ctx.lineWidth = 2.6
		ctx.beginPath()
		ctx.arc(cx, cy, disc - 1.3, 0, Math.PI * 2)
		ctx.stroke()
		drawIcon(ink)
		return canvas.toDataURL("image/png")
	}
	ctx.fillStyle = color
	ctx.beginPath()
	ctx.arc(cx, cy, disc, 0, Math.PI * 2)
	ctx.fill()

	// How close the colour is to the menu bar (about #1e1e1e dark, #ececec
	// light), by contrast ratio. The canvas turns any colour into #rrggbb.
	const hex = String(ctx.fillStyle)
	const luminance = (rgb: number[]) => {
		const [r, g, b] = rgb.map((v) => {
			const c = v / 255
			return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
		})
		return 0.2126 * r + 0.7152 * g + 0.0722 * b
	}
	const own = luminance(
		[1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)),
	)
	const bar = ink === "white" ? luminance([30, 30, 30]) : luminance([236, 236, 236])
	const contrast = (Math.max(own, bar) + 0.05) / (Math.min(own, bar) + 0.05)
	if (contrast < 1.6) {
		ctx.strokeStyle = ink
		ctx.lineWidth = 1.6
		ctx.beginPath()
		ctx.arc(cx, cy, disc - 0.8, 0, Math.PI * 2)
		ctx.stroke()
	}

	drawIcon("white")
	return canvas.toDataURL("image/png")
}

/**
 * Runs in the window: draws two lines of small text, stacked, at 2x for retina,
 * and returns it as a PNG data URL. Black on transparent, so it can be a
 * template image that follows the menu bar's light or dark look. Windows asks
 * for its own ink, scale and longest line.
 */
async function drawSongLines(
	lines: [string, string],
	align: "left" | "right",
	fullLength: boolean,
	style: SongStyle,
	stale = false,
	ink = "black",
	scale = 2,
	limit = Number.POSITIVE_INFINITY,
): Promise<string> {
	const height = 22
	// Cut long text short with an ellipsis, unless asked for the whole thing.
	const maxWidth = fullLength ? limit : 150
	// Roboto Flex at its micro optical size and NTS's Univers Condensed (see
	// client/global.css), with the system font as a fallback.
	const micro = 'RobotoFlexMicro, system-ui, "Helvetica Neue", sans-serif'
	const univers = 'UniversCondensed, "Helvetica Neue", sans-serif'
	type Part = { font: string; caps?: boolean; spacing?: number }
	// Each style: the artist and title parts, their baselines (placed so the
	// text sits centred), and for one line, the gap between them.
	const styles: Record<
		SongStyle,
		{ parts: Part[]; baselines: number[]; gap?: number; capBrackets?: number }
	> = {
		micro: {
			parts: [{ font: `600 9px ${micro}` }, { font: `400 9px ${micro}` }],
			baselines: [8.5, 18.5],
		},
		univers: {
			parts: [
				{ font: `700 10px ${univers}`, caps: true, spacing: 0.2 },
				{ font: `400 10px ${univers}`, caps: true, spacing: 0.2 },
			],
			baselines: [9, 19],
			// All caps: centre the capitals, and redraw brackets to cap height
			// so they never reach past the letters. The number is the extra
			// room inside each bracket, which looks pinched once shortened.
			capBrackets: 0.5,
		},
		line: {
			parts: [
				{ font: `600 11px ${micro}`, caps: true, spacing: 0.3 },
				{ font: `400 11px ${micro}` },
			],
			baselines: [15, 15],
			gap: 7,
		},
	}
	const { parts, baselines: base, gap, capBrackets } = styles[style] ?? styles.micro
	await Promise.all(parts.map((part) => document.fonts.load(part.font)))

	const canvas = document.createElement("canvas")
	const ctx = canvas.getContext("2d") as CanvasRenderingContext2D
	function use(part: Part) {
		ctx.font = part.font
		ctx.letterSpacing = `${part.spacing ?? 0}px`
	}

	// With cap-height brackets, text is drawn in runs: brackets on their own,
	// with extra room on their inner side.
	const opening = "([{"
	const closing = ")]}"
	function runs(text: string) {
		if (capBrackets === undefined) {
			return [text]
		}
		return text.split(/([()[\]{}])/).filter((run) => run !== "")
	}
	function measure(text: string) {
		let width = ctx.measureText(text).width
		for (const run of runs(text)) {
			if (opening.includes(run) || closing.includes(run)) {
				width += capBrackets ?? 0
			}
		}
		return width
	}
	function draw(text: string, x: number, y: number, capHeight: number) {
		let left = x
		for (const run of runs(text)) {
			const isOpening = opening.includes(run)
			const isClosing = closing.includes(run)
			if (!isOpening && !isClosing) {
				ctx.fillText(run, left, y)
				left += ctx.measureText(run).width
				continue
			}
			// Squeeze the bracket's ink to span exactly the capitals.
			if (isClosing) {
				left += capBrackets ?? 0
			}
			const m = ctx.measureText(run)
			const ink = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent
			ctx.save()
			ctx.translate(left, y - capHeight)
			ctx.scale(1, capHeight / ink)
			ctx.fillText(run, 0, m.actualBoundingBoxAscent)
			ctx.restore()
			left += m.width
			if (isOpening) {
				left += capBrackets ?? 0
			}
		}
	}

	// Fit each part to the maximum width, ending with an ellipsis if cut.
	const fitted = lines.map(function (line, idx) {
		const part = parts[idx]
		use(part)
		const full = part.caps ? line.toUpperCase() : line
		let text = full
		while (text.length > 1 && measure(text) > maxWidth) {
			text = text.slice(0, -1)
		}
		return text === full ? full : `${text.trimEnd()}…`
	})
	const widths = fitted.map(function (text, idx) {
		use(parts[idx])
		return measure(text)
	})
	const oneLine = gap !== undefined
	const width = Math.ceil(
		oneLine ? widths[0] + gap + widths[1] : Math.max(...widths),
	)

	canvas.width = Math.ceil(Math.max(1, width) * scale)
	canvas.height = Math.round(height * scale)
	ctx.scale(scale, scale)
	ctx.fillStyle = ink
	// A template image's alpha is all the menu bar uses, so this draws the
	// song faded in both light and dark mode.
	ctx.globalAlpha = stale ? 0.4 : 1
	ctx.textBaseline = "alphabetic"

	ctx.textAlign = "left"

	// The height of each line's capitals.
	const capHeights = parts.map(function (part) {
		use(part)
		return ctx.measureText("H").actualBoundingBoxAscent
	})

	// For all caps, move both lines together so the gap above the capitals
	// matches the gap below them, in whole screen pixels.
	let shift = 0
	if (capBrackets !== undefined) {
		const top = base[0] - capHeights[0]
		const bottom = base[base.length - 1]
		shift = Math.round((height / 2 - (top + bottom) / 2) * scale) / scale
	}

	fitted.forEach(function (text, idx) {
		use(parts[idx])
		let x = 0
		if (oneLine) {
			x = idx === 0 ? 0 : widths[0] + gap
		} else if (align === "right") {
			x = width - widths[idx]
		}
		draw(text, x, base[idx] + shift, capHeights[idx])
	})
	return canvas.toDataURL("image/png")
}

/** How the menu bar song is set: see drawSongLines. */
type SongStyle = "micro" | "univers" | "line"

/** Shortens text to at most `max` characters, ending with an ellipsis. */
function truncate(text: string, max: number): string {
	return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

function makeTray(): Tray {
	const tray = menuBarPlaces.add("logo", makeIcon())
	setTrayImage(tray, makeIcon())
	tray.setIgnoreDoubleClickEvents(true)
	return tray
}

/**
 * Sets a menu bar item's image so the whole item takes right-clicks.
 *
 * Electron catches right-clicks (and the pointer) in a layer over the item,
 * which it sizes to the item as it is when the image is set: before macOS has
 * resized the item for that image. Left-clicks go to the item itself, so they
 * work everywhere, but right-clicks only reached part of it. Setting the same
 * image again once macOS has caught up makes the layer match.
 */
function setTrayImage(tray: Tray, image: NativeImage) {
	tray.setImage(image)
	if (isWindows) {
		return
	}
	for (const delay of [0, 100]) {
		setTimeout(() => {
			if (!tray.isDestroyed()) {
				tray.setImage(image)
			}
		}, delay)
	}
}

/** The cover as a menu bar item: square, and faded like a stale song's text. */
function coverIcon(cover: string, stale: boolean): NativeImage {
	const size = 36
	const small = nativeImage
		.createFromDataURL(cover)
		.resize({ width: size, height: size, quality: "best" })
	const pixels = small.toBitmap()
	if (stale) {
		// Premultiplied, so the colours fade along with the alpha.
		for (let i = 0; i < pixels.length; i++) {
			pixels[i] = Math.round(pixels[i] * 0.4)
		}
	}
	return nativeImage.createFromBitmap(pixels, {
		width: size,
		height: size,
		scaleFactor: 2,
	})
}

/** Where covers show, and the Discogs token that finds more of them. */
function coverItems(application: NTSApplication): MenuItemConstructorOptions[] {
	return [
		{
			label: "In the Tracklist",
			type: "checkbox",
			checked: application.tracklistCover,
			click: (item) => void application.setTracklistCover(item.checked),
		},
		{
			label: isWindows ? "In the Song Strip" : "In the Menu Bar",
			type: "checkbox",
			enabled: application.menuBarSong,
			checked: application.songCover,
			click: (item) => void application.setSongCover(item.checked),
		},
		{ type: "separator" },
		...(discogs.hasToken()
			? [
					{
						label: "Remove Discogs Token",
						click: () => void application.removeDiscogsToken(),
					},
				]
			: [
					{
						label: "Get a Discogs Token...",
						click: () => application.openDiscogsTokens(),
					},
					{
						label: "Use Copied Discogs Token",
						click: () => void application.addDiscogsToken(),
					},
				]),
	]
}

/** How the menu bar song looks: in the song's own menu. */
function songLookItems(application: NTSApplication): MenuItemConstructorOptions[] {
	return [
		{
			label: "Song Style",
			enabled: application.menuBarSong,
			submenu: (
				[
					["univers", "Two Lines, NTS Caps"],
					["micro", "Two Lines"],
					["line", "One Line"],
				] as const
			).map(([style, label]) => ({
				label,
				type: "radio" as const,
				checked: application.songStyle === style,
				click: () => void application.setSongStyle(style),
			})),
		},
		{
			label: "Song Alignment",
			enabled: application.menuBarSong && application.songStyle !== "line",
			submenu: (["left", "right"] as const).map((align) => ({
				label: align === "left" ? "Left" : "Right",
				type: "radio" as const,
				checked: application.songAlign === align,
				click: () => void application.setSongAlign(align),
			})),
		},
		{
			label: "Shorten Long Text",
			type: "checkbox",
			enabled: application.menuBarSong,
			checked: application.songShorten,
			click: (item) => void application.setSongShorten(item.checked),
		},
	]
}

/** A mixtape's stream path, as NTS keys its track feed: "/mixtape34". */
function mixtapePathname(stream: string): string {
	try {
		return new URL(stream).pathname
	} catch {
		return stream
	}
}

/** A song as one line of text: "Artist – Title", or just the title. */
function songText(track: { artist: string; title: string }): string {
	return track.artist ? `${track.artist} – ${track.title}` : track.title
}

/**
 * A song's right-click menu: the song, and how the playing one shows. For the
 * playing song, or another one from a tracklist.
 */
function makeSongMenu(
	application: NTSApplication,
	track: Song | null = application.playingTrack(),
): Menu {
	return Menu.buildFromTemplate([
		{
			label: menuText(
				track ? truncate(songText(track), 60) : application.playingName(),
			),
			enabled: false,
		},
		...songItems(application, track),
		{ type: "separator" },
		...songLookItems(application),
		{ type: "separator" },
		moveBackItem(application),
		{
			label: isWindows ? "Hide Song Strip" : "Hide Song from Menu Bar",
			click: () => void application.setMenuBarSong(false),
		},
	])
}

/** What can be done with a song: find it, or copy it. */
function songItems(
	application: NTSApplication,
	track: Song | null,
): MenuItemConstructorOptions[] {
	const search = (service: TrackSearch["service"]) =>
		track &&
		application.searchTrack({ service, artist: track.artist, title: track.title })
	return [
		...trackServices.map(({ id, name }) => ({
			label: `Find on ${name}`,
			enabled: Boolean(track),
			click: () => search(id),
		})),
		{ type: "separator" },
		{
			// Plain "Artist – Title", ready to paste into a chat.
			label: "Copy Track ID",
			enabled: Boolean(track),
			click: () => track && clipboard.writeText(songText(track)),
		},
		{
			label: "Find Lyrics",
			enabled: Boolean(track),
			click: () => search("lyrics"),
		},
	]
}

/** Undoes dragging the song strip somewhere. */
function moveBackItem(application: NTSApplication): MenuItemConstructorOptions {
	return {
		label: "Move Back over the Tray",
		visible: isWindows,
		enabled: application.songStripPlace !== null,
		click: () => {
			application.songStrip?.resetPlace()
			void application.setSongStripPlace(null)
		},
	}
}

/** Windows: where the 1 and 2 buttons are. */
function channelButtonItems(
	application: NTSApplication,
): MenuItemConstructorOptions[] {
	const places: [ChannelButtons, string][] = [
		["tray", "In the Tray"],
		["strip", "Floating"],
		["hidden", "Hidden"],
	]
	return [
		...places.map(([where, label]) => ({
			label,
			type: "radio" as const,
			checked: application.channelButtons === where,
			click: () => void application.setChannelButtons(where),
		})),
		{ type: "separator" },
		// The buttons have no menu of their own, and the song isn't always there.
		moveBackItem(application),
	]
}

async function makeMenu(application: NTSApplication): Promise<Menu> {
	const h = await history.read()
	const hasCredentials = await credentials.has()

	const live = ([1, 2] as const).map(function (channel) {
		const playing = application.playing === channel
		const name = application.liveNames[channel]
		return {
			// Same text either way; only the symbol says whether it's playing.
			label: `${playing ? "■" : "▶"}  NTS ${channel}${name ? `   ${menuText(name)}` : ""}`,
			click: () => application.playChannel(channel),
		}
	})

	// On Windows the song strip can be hidden, so its menu is in here as well.
	const track = isWindows ? application.playingTrack() : null
	const song: MenuItemConstructorOptions[] = track
		? [
				{
					label: menuText(truncate(songText(track), 60)),
					submenu: songItems(application, track),
				},
			]
		: []

	// Grouped from most used to least: listening, archive shows, nts.live
	// pages, settings, then the app itself.
	return Menu.buildFromTemplate([
		...live,
		...song,
		{ type: "separator" },
		{
			label: "Infinite Mixtapes",
			enabled: application.mixtapes.list.length > 0,
			submenu: [
				...application.mixtapes.list.map((mixtape) => ({
					label: menuText(mixtape.title),
					type: "checkbox" as const,
					checked:
						application.mixtapes.playing &&
						application.mixtapes.selected === mixtape.alias,
					click: () => application.playMixtape(mixtape.alias),
				})),
				{ type: "separator" },
				{
					label: "Stop",
					enabled: application.mixtapes.playing,
					click: () => application.playMixtape(null),
				},
			],
		},
		{ type: "separator" },
		{
			label: "Load Archive Show...",
			click: () => application.browse(),
		},
		{
			// Windows can't take links dropped on a tray icon, and copying one is
			// often easier anyway.
			label: "Play Copied Show Link",
			click: () => void application.openURL(clipboard.readText().trim()),
		},
		{
			label: "Recent Archive Shows",
			submenu: [
				...h.map((entry) => ({
					label: menuText(entry.name),
					click: () => void application.openURL(entry.url),
				})),
				{
					type: "separator",
				},
				{
					label: "Clear",
					enabled: h.length > 0,
					click: () => history.clear(),
				},
			],
		},
		{ type: "separator" },
		{
			label: "Open Schedule...",
			click: () => application.openSchedule(),
		},
		{
			label: "Open Favourites...",
			click: () => application.openMyNTS(),
		},
		{
			label: "Open Explore...",
			click: () => application.openExplore(),
		},
		{
			label: "Open Shop...",
			click: () => application.openShop(),
		},
		{ type: "separator" },
		isWindows
			? {
					label: "Channel Buttons",
					submenu: channelButtonItems(application),
				}
			: {
					label: "Show 1 and 2 in Menu Bar",
					type: "checkbox",
					checked: application.channelButtons === "tray",
					click: (item) =>
						void application.setChannelButtons(item.checked ? "tray" : "hidden"),
				},
		{
			label: isWindows ? "Show Song Strip" : "Show Song in Menu Bar",
			type: "checkbox",
			checked: application.menuBarSong,
			click: (item) => void application.setMenuBarSong(item.checked),
		},
		{
			label: "Cover Art",
			submenu: coverItems(application),
		},
		{
			label: "Notify on New Song",
			type: "checkbox",
			checked: application.notifySongs,
			click: (item) => void application.setNotifySongs(item.checked),
		},
		{
			label: isWindows ? "Colorless Icons" : "Colorless Menu Bar",
			type: "checkbox",
			checked: application.colorless,
			click: (item) => void application.setColorless(item.checked),
		},
		{ type: "separator" },
		{
			label: "Help",
			click: () => application.showHelp(),
		},
		...(application.updates ? [application.updates.menuItem()] : []),
		{
			label: isWindows ? `About (${app.getVersion()})` : "About",
			click: () => application.openAbout(),
		},
		{
			label: isWindows ? "Start with Windows" : "Open at Login",
			type: "checkbox",
			checked: isOpenAtLogin(),
			click: (item) => void application.setOpenAtLogin(item.checked),
		},
		{ type: "separator" },
		{
			label: "Reload",
			click: () => application.reload(),
		},
		!hasCredentials
			? {
					label: "Log in to get live tracks...",
					click: () => application.login(),
				}
			: {
					label: "Log out",
					click: () => application.liveTracks.logout(),
				},
		{ label: "Quit", role: "quit" },
	])
}
