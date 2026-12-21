import { execFileSync } from "node:child_process"
import {
	type BrowserWindow,
	type NativeImage,
	type Rectangle,
	type Tray,
	nativeImage,
	screen,
} from "electron"

/**
 * What Windows does differently from the Mac's menu bar: icons in the system
 * tray are small squares that nothing inks for us, and the taskbar is usually
 * at the bottom of the screen.
 */

export const isWindows = process.platform === "win32"

/** Passed when Windows starts the app at login, so it starts in the tray. */
export const HIDDEN_FLAG = "--hidden"

export type Ink = "white" | "black"

let ink: Ink | null = null

/**
 * The colour that reads on the taskbar. The taskbar has its own light or dark
 * setting, apart from the one for apps that nativeTheme follows.
 */
export function taskbarInk(): Ink {
	if (!ink) {
		ink = readTaskbarInk()
	}
	return ink
}

/** Reads the taskbar's look again the next time it's needed. */
export function forgetTaskbarInk() {
	ink = null
}

function readTaskbarInk(): Ink {
	try {
		const out = execFileSync(
			"reg",
			[
				"query",
				"HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize",
				"/v",
				"SystemUsesLightTheme",
			],
			{ encoding: "utf-8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] },
		)
		return /0x1\b/.test(out) ? "black" : "white"
	} catch {
		// Not set: Windows' default taskbar is dark.
		return "white"
	}
}

/**
 * Fits an image into a square tray icon at the size Windows draws it, so it
 * isn't scaled again. With an ink only the image's shape is used, like a
 * template image on the Mac; without one it keeps its colours.
 */
export function trayIcon(source: NativeImage, ink: Ink | null): NativeImage {
	const side = Math.round(16 * screen.getPrimaryDisplay().scaleFactor)
	const trimmed = trim(source)
	const { width, height } = trimmed.getSize()
	const ratio = side / Math.max(width, height)
	const w = Math.max(1, Math.round(width * ratio))
	const h = Math.max(1, Math.round(height * ratio))
	const pixels = trimmed.resize({ width: w, height: h, quality: "best" }).toBitmap()

	// Bitmaps are BGRA, with the colours already multiplied by the alpha.
	const square = Buffer.alloc(side * side * 4)
	const left = Math.floor((side - w) / 2)
	const top = Math.floor((side - h) / 2)
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const from = (y * w + x) * 4
			const to = ((y + top) * side + x + left) * 4
			const alpha = pixels[from + 3]
			for (let c = 0; c < 3; c++) {
				square[to + c] =
					ink === null ? pixels[from + c] : ink === "white" ? alpha : 0
			}
			square[to + 3] = alpha
		}
	}
	return nativeImage.createFromBitmap(square, { width: side, height: side })
}

/** Cuts the empty space from around an image. */
function trim(image: NativeImage): NativeImage {
	const { width, height } = image.getSize()
	const pixels = image.toBitmap()
	let [left, top, right, bottom] = [width, height, -1, -1]
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (pixels[(y * width + x) * 4 + 3] > 8) {
				left = Math.min(left, x)
				right = Math.max(right, x)
				top = Math.min(top, y)
				bottom = Math.max(bottom, y)
			}
		}
	}
	if (right < 0) {
		return image
	}
	return image.crop({
		x: left,
		y: top,
		width: right - left + 1,
		height: bottom - top + 1,
	})
}

export const MARGIN = 12

// A taskbar that hides itself isn't taken off the work area, so keep clear of
// where it slides in.
export const TASKBAR_HEIGHT = 48

type Place = { getBounds(): Rectangle }

/**
 * Puts the window by the tray icon, whichever side the taskbar is on, or by
 * the song strip if it was opened from there. It never covers the strip.
 */
export function placeWindow(
	window: BrowserWindow,
	anchor: Place,
	size: { width: number; height: number },
	strip: Place | null,
) {
	// With the size as well: on a scaled display, only moving a window makes
	// it grow a little every time.
	window.setBounds(windowPlace(anchor, size, strip))
}

/** Where placeWindow puts the window. */
export function windowPlace(
	anchor: Place,
	size: { width: number; height: number },
	strip: Place | null,
): Rectangle {
	const at = anchor.getBounds()
	const known = at.width > 0 && at.height > 0
	const centre = {
		x: Math.round(at.x + at.width / 2),
		y: Math.round(at.y + at.height / 2),
	}
	const { workArea, bounds } = known
		? screen.getDisplayNearestPoint(centre)
		: screen.getPrimaryDisplay()
	const left = workArea.x + MARGIN
	const right = workArea.x + workArea.width - size.width - MARGIN
	const top = Math.max(workArea.y, bounds.y + TASKBAR_HEIGHT) + MARGIN
	const bottom =
		Math.min(
			workArea.y + workArea.height,
			bounds.y + bounds.height - TASKBAR_HEIGHT,
		) -
		size.height -
		MARGIN
	const x = known
		? Math.round(Math.min(right, Math.max(left, centre.x - size.width / 2)))
		: right
	let y = known && centre.y < bounds.y + bounds.height / 2 ? top : bottom

	const song = strip?.getBounds()
	if (song) {
		const overlaps =
			x < song.x + song.width &&
			x + size.width > song.x &&
			y < song.y + song.height + GAP &&
			y + size.height + GAP > song.y
		if (anchor === strip || overlaps) {
			const above = song.y - size.height - GAP
			y = above >= bounds.y ? above : song.y + song.height + GAP
		}
	}
	return { x, y, ...size }
}

/** Between the window and the song strip. */
const GAP = 8

/** Whether the pointer is over one of these tray icons. */
export function pointerOver(trays: (Tray | null | undefined)[]): boolean {
	const { x, y } = screen.getCursorScreenPoint()
	return trays.some((tray) => {
		if (!tray || tray.isDestroyed()) {
			return false
		}
		const at = tray.getBounds()
		return x >= at.x && x < at.x + at.width && y >= at.y && y < at.y + at.height
	})
}

/** The address in a Windows internet shortcut (.url) file. */
export function shortcutURL(content: string): string | null {
	return /^URL=(.+)$/im.exec(content)?.[1].trim() ?? null
}

/** Text for a menu item: Windows takes a single & for a keyboard hint. */
export function menuText(text: string): string {
	return isWindows ? text.replace(/&/g, "&&") : text
}
