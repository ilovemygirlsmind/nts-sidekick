import path from "node:path"
import { BrowserWindow, type Rectangle, type Tray, ipcMain, screen } from "electron"

import { MARGIN, TASKBAR_HEIGHT } from "./windows"

/**
 * The song playing now, in a small box over the tray: Windows' answer to the
 * song in the Mac's menu bar, as the tray only holds icons. The 1, 2 and logo
 * of that menu bar can sit in a row below it, and then stay when nothing plays.
 */

/** Where the strip was dragged to. The edge is the one that stays put when a
 * longer or shorter song changes its width. With buttons, so does the bottom. */
export type StripPlace = {
	edge: "left" | "right"
	x: number
	y: number
	bottom?: number
}

export type StripButton = "1" | "2" | "logo"

/** How a button looks: its image, on a disc of its colour while it plays. */
export type StripButtons = Record<
	StripButton,
	{
		image: string
		color: string | null
		playing: boolean
		title: string
		/** Without colour: white while it plays, with the number or icon in black. */
		colorless?: boolean
		/** On a disc: the mixtape in the logo's place. */
		disc?: boolean
	}
>

type Handlers = {
	/** A click on one of the buttons, or (null) on the song. */
	onClick: (button: StripButton | null) => void
	onMenu: (button: StripButton | null) => void
	/** The wheel turned over the logo, by this many clicks. */
	onTurn: (by: number) => void
	onMoved: (place: StripPlace) => void
	/** The strip moved up or down by itself, along with the taskbar. */
	onShift: (dy: number) => void
	/** The song came or went, so the strip got taller or shorter. */
	onResize: () => void
}

// Windows makes no window lower than 39 pixels, so fill that out evenly.
const PADDING = { x: 8, y: 6 }

// The row of buttons, and the space between it and the song.
const ROW = { width: 120, height: 40 }
const ROW_GAP = 4

// How often to look whether a taskbar that hides itself is showing, and how
// long the strip takes to make room for it.
const WATCH_MS = 100
const SHIFT_MS = 160

// How long the box takes to fit a new song and fade to it. The window keeps its
// size meanwhile: resizing it moves what's in it before that is drawn again,
// which shows as a jolt. So the window is as large as the strip can get, and
// see-through, and the box changes inside it.
const CHANGE_MS = 180
// Until the window is cut down to the new box: a little later, to be sure.
const CUT_MS = CHANGE_MS + 120

const page = `<!doctype html>
<meta charset="utf-8">
<style>
	html, body { margin: 0; height: 100%; overflow: hidden; background: transparent; }
	body { display: flex; flex-direction: column; justify-content: flex-end; align-items: flex-end; cursor: pointer; user-select: none; }
	body.left { align-items: flex-start; }
	[hidden] { display: none !important; }
	img { display: block; pointer-events: none; }
	#song { flex: none; position: relative; overflow: hidden; background: black; transition: width ${CHANGE_MS}ms ease-out, opacity ${CHANGE_MS}ms ease-out; }
	#song.gone { opacity: 0; pointer-events: none; }
	/* A song, on the side that stays put. A new one fades in over the last. */
	.face { position: absolute; top: 0; right: 0; height: 100%; display: flex; align-items: center; background: black; }
	.left .face { right: auto; left: 0; }
	#row { flex: none; display: flex; width: ${ROW.width}px; height: ${ROW.height}px; background: black; }
	#song:not([hidden]) + #row { margin-top: ${ROW_GAP}px; }
	#row div { flex: 1; display: flex; align-items: center; justify-content: center; }
	.cover { flex: none; align-self: stretch; aspect-ratio: 1; object-fit: cover; }
	.cover.stale { opacity: 0.4; }
	.text { margin: auto; }
	#song:hover .face, #row div:hover { background: #262626; }
	#row img { width: 22px; height: 22px; }
	/* The logo and the idle 1 and 2 are drawn in black. */
	#row div:not(.playing, .disc) img, #row .playing.colorless img { filter: invert(1); }
	#row .disc span { display: flex; align-items: center; justify-content: center; box-sizing: border-box; width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid white; }
	#row .disc.playing span { border: none; }
	#row .disc img { width: 14px; height: 14px; }
	#row div:not(.disc) span img { width: 24px; height: auto; }
</style>
<div id="song" class="gone" hidden></div>
<div id="row">
	<div data-button="1"><img alt="1"></div>
	<div data-button="2"><img alt="2"></div>
	<div data-button="logo"><span><img alt="NTS"></span></div>
</div>
<script>
	const song = document.getElementById("song")
	const row = document.getElementById("row")
	// The song shown, or on its way: a later one takes its place.
	let shown = null
	let turn = 0
	const showSong = async (next) => {
		const key = next && JSON.stringify(next)
		if (key === shown) return
		shown = key
		const mine = ++turn
		if (!next) {
			song.classList.add("gone")
			setTimeout(() => {
				if (mine !== turn) return
				song.hidden = true
				song.replaceChildren()
			}, ${CHANGE_MS})
			return
		}
		const { url, width, height, title, box, cover, stale } = next
		const face = document.createElement("div")
		face.className = "face"
		face.style.width = box.width + "px"
		const add = (name, src) => {
			const image = document.createElement("img")
			image.className = name
			image.alt = ""
			image.src = src
			face.append(image)
			return image
		}
		if (cover) add("cover", cover).classList.toggle("stale", stale)
		const text = add("text", url)
		text.style.width = width + "px"
		text.style.height = height + "px"
		// Only once it can be drawn, so that it never shows half there.
		await Promise.all([...face.children].map((image) => image.decode().catch(() => {})))
		if (mine !== turn) return
		song.title = title
		song.style.height = box.height + "px"
		if (song.hidden) {
			// Nothing to change from: just fade in.
			song.style.transition = "none"
			song.style.width = box.width + "px"
			song.replaceChildren(face)
			song.hidden = false
			song.offsetWidth
			song.style.transition = ""
		} else {
			song.append(face)
			const fade = face.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ${CHANGE_MS}, easing: "ease-out" })
			fade.onfinish = () => {
				while (face.previousSibling) face.previousSibling.remove()
			}
			song.style.width = box.width + "px"
		}
		song.classList.remove("gone")
	}
	electron.addListener("strip-state", (_evt, state) => {
		document.body.className = state.align
		showSong(state.song)
		row.hidden = !state.buttons
		for (const button of state.buttons ? row.children : []) {
			const { image, color, playing, title, colorless, disc } = state.buttons[button.dataset.button]
			const img = button.querySelector("img")
			if (img.src !== image) img.src = image
			button.title = title
			button.classList.toggle("playing", playing)
			button.classList.toggle("colorless", Boolean(colorless))
			button.classList.toggle("disc", Boolean(disc))
			const circle = button.querySelector("span")
			if (circle) circle.style.background = playing && color ? color : ""
		}
	})
	const buttonAt = (evt) =>
		evt.target.closest?.("[data-button]")?.dataset.button ?? null
	let press = null
	let dragging = false
	addEventListener("pointerdown", (evt) => {
		if (evt.button !== 0) return
		press = { x: evt.screenX, y: evt.screenY, button: buttonAt(evt) }
		dragging = false
		document.body.setPointerCapture(evt.pointerId)
		electron.send("strip-press")
	})
	addEventListener("pointermove", (evt) => {
		if (!press) return
		if (!dragging && Math.hypot(evt.screenX - press.x, evt.screenY - press.y) < 5) return
		dragging = true
		electron.send("strip-drag")
	})
	addEventListener("pointerup", (evt) => {
		if (!press || evt.button !== 0) return
		const { button } = press
		press = null
		if (dragging) electron.send("strip-drop")
		else electron.send("strip-click", button)
	})
	addEventListener("pointercancel", () => {
		if (press && dragging) electron.send("strip-drop")
		press = null
	})
	addEventListener("contextmenu", (evt) => {
		evt.preventDefault()
		electron.send("strip-menu", buttonAt(evt))
	})
	// One click of the wheel is one mixtape, as on the dial: see mixtapes.tsx.
	let wheel = 0
	let wheelAt = 0
	addEventListener("wheel", (evt) => {
		if (buttonAt(evt) !== "logo" || !evt.wheelDeltaY) return
		const units = -evt.wheelDeltaY
		const rested = evt.timeStamp - wheelAt > 300
		wheelAt = evt.timeStamp
		wheel = rested || Math.sign(units) !== Math.sign(wheel) ? units : wheel + units
		const clicks = Math.trunc(wheel / 120)
		if (clicks !== 0) {
			wheel -= clicks * 120
			electron.send("strip-turn", clicks)
		}
	})
</script>`

type Song = {
	url: string
	width: number
	height: number
	title: string
	/** Its cover, on the left of the box and as tall. */
	cover: string | null
	stale: boolean
	/** The box around it. */
	box: { width: number; height: number }
}

export class SongStrip {
	window: BrowserWindow
	ready: Promise<void>
	place: StripPlace | null
	/** The song and the buttons together, without the room around them. */
	size = { width: 1, height: 1 }
	/** Where that is on the screen, and the see-through window around it. */
	bounds: Rectangle = { x: 0, y: 0, width: 1, height: 1 }
	canvas: Rectangle | null = null
	song: Song | null = null
	buttons: StripButtons | null = null
	/** The shape the window was last cut to. */
	shape = ""
	/** The boxes the strip is changing from, until it's done. */
	leaving: Rectangle[] = []
	cutting: ReturnType<typeof setTimeout> | null = null
	/** Where in the strip it was pressed, while it's dragged. */
	grip = { x: 0, y: 0 }
	dragging = false
	tray: Tray
	onShift: (dy: number) => void
	onResize: () => void
	/** Whether the strip sits above the taskbar, or in the corner without it. */
	raised = true
	watch: ReturnType<typeof setInterval>
	shift: ReturnType<typeof setInterval> | null = null

	constructor(tray: Tray, place: StripPlace | null, handlers: Handlers) {
		this.tray = tray
		this.place = place
		this.onShift = handlers.onShift
		this.onResize = handlers.onResize
		this.raised = this.taskbarShows()
		this.watch = setInterval(() => this.followTaskbar(), WATCH_MS)
		this.window = new BrowserWindow({
			...this.size,
			show: false,
			frame: false,
			// Square, like the rest of NTS.
			thickFrame: false,
			resizable: false,
			minimizable: false,
			maximizable: false,
			skipTaskbar: true,
			alwaysOnTop: true,
			// Clicking it leaves the focus, and so the player's window, alone.
			focusable: false,
			transparent: true,
			backgroundColor: "#00000000",
			hasShadow: false,
			webPreferences: {
				nodeIntegration: false,
				contextIsolation: true,
				sandbox: true,
				preload: path.resolve(__dirname, "preload.js"),
			},
		})
		this.raise()
		this.ready = this.window.loadURL(
			`data:text/html;charset=utf-8,${encodeURIComponent(page)}`,
		)

		const on = <A>(name: string, handler: (arg: A) => void) => {
			ipcMain.removeAllListeners(name)
			ipcMain.on(name, (_evt, arg: A) => handler(arg))
		}
		on("strip-click", handlers.onClick)
		on("strip-menu", handlers.onMenu)
		on("strip-turn", handlers.onTurn)
		on("strip-press", () => {
			this.dragging = false
			this.stopShift()
			const at = screen.getCursorScreenPoint()
			const { x, y } = this.bounds
			this.grip = { x: at.x - x, y: at.y - y }
		})
		on("strip-drag", () => {
			this.dragging = true
			const at = screen.getCursorScreenPoint()
			this.setPosition(at.x - this.grip.x, at.y - this.grip.y)
		})
		on("strip-drop", () => {
			this.dragging = false
			const { x, y, width, height } = this.bounds
			const { bounds } = screen.getDisplayMatching(this.bounds)
			const isRight = x + width / 2 > bounds.x + bounds.width / 2
			this.place = {
				edge: isRight ? "right" : "left",
				x: isRight ? x + width : x,
				y,
				bottom: y + height,
			}
			// The song may have changed, and its width, on the way, and the song
			// and buttons line up on the side it's on now.
			void this.arrange()
			handlers.onMoved(this.place)
		})
	}

	/**
	 * Puts the strip over all other windows. At its usual level Electron keeps
	 * a window right behind the taskbar, and it's left under everything else
	 * when Windows lowers that. Asking again brings it back from there.
	 */
	raise() {
		this.window.setAlwaysOnTop(true, "pop-up-menu")
	}

	getBounds(): Rectangle {
		return this.bounds
	}

	isVisible(): boolean {
		return !this.window.isDestroyed() && this.window.isVisible()
	}

	/** Shows a song, drawn as an image of the given size. */
	async showSong(
		url: string,
		image: { width: number; height: number },
		title: string,
		cover: string | null = null,
		stale = false,
	) {
		const height = Math.ceil(image.height) + PADDING.y * 2
		const box = {
			width: Math.ceil(image.width) + PADDING.x * 2 + (cover ? height : 0),
			height,
		}
		const changed = title !== this.song?.title
		this.song = { url, ...image, title, cover, stale, box }
		await this.arrange()
		if (changed && !this.window.isDestroyed()) {
			this.raise()
		}
	}

	async hideSong() {
		this.song = null
		await this.arrange()
	}

	/** Shows the buttons below the song, or (null) takes them away. */
	async setButtons(buttons: StripButtons | null) {
		this.buttons = buttons
		await this.arrange()
	}

	/** Lays out the song and the buttons, whichever there are. */
	async arrange() {
		await this.ready
		if (this.window.isDestroyed() || (!this.song && !this.buttons)) {
			return
		}
		const { song, buttons } = this
		this.window.webContents.send("strip-state", {
			song,
			buttons,
			align: this.place?.edge ?? "right",
		})
		const was = this.size.height
		// What's there now stays in view while the strip changes.
		const boxes = this.boxes()
		this.size = {
			width: Math.max(song?.box.width ?? 0, buttons ? ROW.width : 0),
			height:
				(song?.box.height ?? 0) +
				(buttons ? ROW.height : 0) +
				(song && buttons ? ROW_GAP : 0),
		}
		if (!this.dragging) {
			this.settle()
		}
		this.keep(boxes)
		if (!this.window.isVisible()) {
			this.window.showInactive()
		}
		if (this.size.height !== was) {
			this.onResize()
		}
	}

	/** Where the song and the buttons are in the window. */
	boxes(): Rectangle[] {
		const { canvas, size, bounds } = this
		if (!canvas) {
			return []
		}
		const left = this.place?.edge === "left"
		const box = (of: { width: number; height: number }, y: number) => ({
			x: bounds.x - canvas.x + (left ? 0 : size.width - of.width),
			y: bounds.y - canvas.y + y,
			width: of.width,
			height: of.height,
		})
		const boxes: Rectangle[] = []
		if (this.song) {
			boxes.push(box(this.song.box, 0))
		}
		if (this.buttons) {
			boxes.push(box(ROW, size.height - ROW.height))
		}
		return boxes
	}

	/** Leaves room for these boxes too, until the strip has changed. */
	keep(boxes: Rectangle[]) {
		if (JSON.stringify(boxes) === JSON.stringify(this.boxes())) {
			return
		}
		this.leaving.push(...boxes)
		this.cut()
		clearTimeout(this.cutting ?? undefined)
		this.cutting = setTimeout(() => {
			this.leaving = []
			if (!this.window.isDestroyed()) {
				this.cut()
			}
		}, CUT_MS)
	}

	/**
	 * Cuts the window to the song and the buttons, so that clicks beside and
	 * between them go to whatever is behind.
	 */
	cut() {
		const shape = [...this.boxes(), ...this.leaving]
		if (shape.length === 0) {
			return
		}
		const key = JSON.stringify(shape)
		if (key !== this.shape) {
			this.shape = key
			this.window.setShape(shape)
		}
	}

	/**
	 * Whether the taskbar is in view. One that hides itself slides off the
	 * bottom of the screen, and takes the tray icon's position with it.
	 */
	taskbarShows(): boolean {
		if (this.tray.isDestroyed()) {
			return this.raised
		}
		const at = this.tray.getBounds()
		const { bounds } = screen.getPrimaryDisplay()
		const bottom = bounds.y + bounds.height
		return at.height === 0 || at.y < bottom - TASKBAR_HEIGHT / 2
	}

	/** Drops into the corner when the taskbar hides, and back up for it. */
	followTaskbar() {
		if (this.dragging || !this.isVisible()) {
			return
		}
		const raised = this.taskbarShows()
		if (raised === this.raised) {
			return
		}
		this.raised = raised
		this.raise()
		if (this.place) {
			return
		}
		this.stopShift()
		const from = this.bounds.y
		const to = this.corner(raised).y
		const start = Date.now()
		let last = from
		this.shift = setInterval(() => {
			const t = Math.min(1, (Date.now() - start) / SHIFT_MS)
			const y = Math.round(from + (to - from) * (1 - (1 - t) ** 3))
			if (y !== last) {
				// A new song on the way changes the width, and so the x.
				this.setPosition(this.corner(raised).x, y)
				this.onShift(y - last)
				last = y
			}
			if (t === 1) {
				this.stopShift()
			}
		}, 10)
	}

	stopShift() {
		if (this.shift) {
			clearInterval(this.shift)
			this.shift = null
		}
	}

	destroy() {
		clearInterval(this.watch)
		clearTimeout(this.cutting ?? undefined)
		this.stopShift()
		if (!this.window.isDestroyed()) {
			this.window.destroy()
		}
	}

	/** Back to its own corner, over the tray. */
	resetPlace() {
		this.place = null
		void this.arrange()
	}

	/** Puts the strip where it belongs, for its size. */
	settle() {
		const { width, height } = this.size
		if (this.place) {
			const { edge, x, y } = this.place
			if (this.buttons) {
				// The buttons stay put as the song over them comes and goes.
				this.place.bottom ??= y + height
			}
			const top = this.buttons ? (this.place.bottom ?? y) - height : y
			this.setPosition(edge === "right" ? x - width : x, top)
			return
		}
		// Already on its way: only the width can have changed.
		if (this.shift) {
			this.setPosition(this.corner(this.raised).x, this.bounds.y)
			return
		}
		this.raised = this.taskbarShows()
		const { x, y } = this.corner(this.raised)
		this.setPosition(x, y)
	}

	/** The strip's own corner, above the taskbar or without it. */
	corner(raised: boolean): Rectangle {
		const { width, height } = this.size
		const { workArea, bounds } = screen.getPrimaryDisplay()
		// A taskbar that stays put is already left out of the work area.
		const bottom = Math.min(
			workArea.y + workArea.height,
			bounds.y + bounds.height - (raised ? TASKBAR_HEIGHT : 0),
		)
		return {
			x: workArea.x + workArea.width - width - MARGIN,
			y: bottom - height - MARGIN,
			width,
			height,
		}
	}

	/**
	 * What to keep the player's window clear of. It sits right above, and
	 * moves along when the strip does: see onShift and onResize.
	 */
	reserved(): Rectangle {
		return this.getBounds()
	}

	/** Moves the strip, keeping all of it on the screen. */
	setPosition(x: number, y: number) {
		const { width, height } = this.size
		const at = { x: Math.round(x), y: Math.round(y), width, height }
		const { bounds, workArea } = screen.getDisplayMatching(at)
		this.bounds = {
			...at,
			x: Math.max(bounds.x, Math.min(bounds.x + bounds.width - width, at.x)),
			y: Math.max(bounds.y, Math.min(bounds.y + bounds.height - height, at.y)),
		}
		// Room for the longest song, from the corner that stays put.
		const room = {
			width: Math.max(width, Math.round(workArea.width * 0.7)),
			height: Math.max(height, this.buttons ? ROW.height * 2 + ROW_GAP : ROW.height),
		}
		const left = this.place?.edge === "left"
		const canvas = {
			x: left ? this.bounds.x : this.bounds.x + width - room.width,
			y: this.bounds.y + height - room.height,
			...room,
		}
		if (JSON.stringify(canvas) !== JSON.stringify(this.canvas)) {
			this.canvas = canvas
			this.window.setBounds(canvas)
		}
		this.cut()
	}
}
