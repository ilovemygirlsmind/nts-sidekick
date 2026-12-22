import classnames from "classnames"
import { type MouseEvent, useCallback, useState } from "react"

import type { TrackSearch } from "~/app/application"
import { shortcuts } from "~/app/track-services"
import { electron } from "~/client/electron"
import { Indicator } from "~/client/indicator"
import { usePreferences } from "~/client/lib/preferences"
import { useCover } from "~/client/lib/use-cover"
import { notify } from "~/client/notifications"

import { ServiceIcon } from "./service-icon"
import { Shortcuts } from "./shortcuts"
import css from "./styles.module.css"

export type Track = {
	title: string
	artist: string
	start?: number | null
	end?: number | null
}

type TracklistProps = {
	tracklist: Track[]
	position: number
	formatPosition: (position: number) => string
	onSeek?: (position: number) => void
	/**
	 * Leave the pinned "Now playing" track out of the list below it. Live
	 * tracklists use this: the list is then the tracks played before.
	 */
	omitCurrent?: boolean
}

export function Tracklist(props: TracklistProps) {
	const { tracklist, onSeek, position, formatPosition, omitCurrent = false } = props
	// The track whose buttons were right-clicked, to pick others: its buttons stay in view.
	const [picking, setPicking] = useState<Track | null>(null)
	const closeShortcuts = useCallback(() => setPicking(null), [])
	if (tracklist.length === 0) {
		return null
	}

	const currentIndex = tracklist.findIndex((track) => isActive(track, position))
	const current = currentIndex === -1 ? null : tracklist[currentIndex]
	const rest =
		omitCurrent && current
			? tracklist.filter((_, index) => index !== currentIndex)
			: tracklist

	return (
		<div>
			{picking && <Shortcuts onClose={closeShortcuts} />}
			{current && (
				<NowPlaying track={current} onShortcuts={() => setPicking(current)} />
			)}
			{rest.length > 0 && (
				<>
					<div className={css.heading}>
						{omitCurrent && current ? "Earlier" : "Tracklist"}
					</div>
					<ul className={css.tracklist}>
						{rest.map((track, index) => (
							<TrackItem
								key={`${track.start}_${index}`}
								track={track}
								active={track === current}
								onSeek={onSeek}
								picking={
									picking?.start === track.start && picking?.title === track.title
								}
								onShortcuts={() => setPicking(track)}
								formatPosition={formatPosition}
							/>
						))}
					</ul>
				</>
			)}
		</div>
	)
}

function isActive(track: Track, position: number): boolean {
	const from = track.start
	const to = track.end ?? null
	if (!from) {
		return false
	}
	return !to || (from <= position && position < to)
}

function useCopy(track: Track) {
	const { artist, title } = track
	return useCallback(
		function () {
			navigator.clipboard.writeText(`${artist} - ${title}`)
			notify({ message: "copied to clipboard!", ttl: 2000 })
		},
		[artist, title],
	)
}

/** The song's menu, on a right-click. On its buttons, that picks those instead. */
function useMenu(track: Track) {
	const { artist, title } = track
	return useCallback(
		function (evt: MouseEvent) {
			evt.preventDefault()
			electron.send("track-menu", { artist, title })
		},
		[artist, title],
	)
}

function NowPlaying(props: { track: Track; onShortcuts: () => void }) {
	const { track, onShortcuts } = props
	const { preferences } = usePreferences()
	const cover = useCover(
		track.artist,
		track.title,
		preferences.tracklistCover === true,
	)
	const handleClick = useCopy(track)
	const handleMenu = useMenu(track)

	return (
		<div className={css.now} onContextMenu={handleMenu}>
			{cover && <img src={cover} className={css.cover} alt="" draggable={false} />}
			<div className={css.nowText}>
				<div className={css.label}>
					Now playing <Indicator className={css.indicator} />
				</div>
				<div className={css.nowRow}>
					<button type="button" className={css.nowInfo} onClick={handleClick}>
						<div className={css.nowArtist}>{track.artist}</div>
						<div className={css.nowTitle}>{track.title}</div>
					</button>
					<ServiceButtons track={track} onShortcuts={onShortcuts} />
				</div>
			</div>
		</div>
	)
}

type TrackProps = {
	track: Track
	active: boolean
	onSeek?: (position: number) => void
	formatPosition: (position: number) => string
	/** Whether its shortcuts are being picked. */
	picking: boolean
	onShortcuts: () => void
}

function TrackItem(props: TrackProps) {
	const { track, active, formatPosition, onSeek, picking, onShortcuts } = props
	const from = track.start
	const handleClick = useCopy(track)
	const handleMenu = useMenu(track)

	const handleSeek = useCallback(
		function (evt: MouseEvent<HTMLDivElement>) {
			evt.stopPropagation()
			if (typeof from !== "number" || !onSeek) {
				return
			}
			onSeek(from)
		},
		[onSeek, from],
	)

	return (
		<li
			onClick={handleClick}
			onContextMenu={handleMenu}
			className={classnames(
				css.track,
				active && css.active,
				onSeek && css.seekable,
				picking && css.picking,
			)}
		>
			<div className={css.time} onClick={handleSeek}>
				{typeof from === "number" ? (
					<span className={css.from}>{formatPosition(from)}</span>
				) : (
					<span className={classnames(css.from, css.unknown)}>--:--</span>
				)}
			</div>

			<div className={css.info}>
				<div className={css.artist}>{track.artist}</div>
				<div className={css.title}>{track.title}</div>
			</div>

			<ServiceButtons
				track={track}
				className={css.rowServices}
				onShortcuts={onShortcuts}
			/>
		</li>
	)
}

type ServiceButtonsProps = {
	track: Track
	className?: string
	/** A right-click on the buttons, to pick others. */
	onShortcuts: () => void
}

function ServiceButtons(props: ServiceButtonsProps) {
	const { track, className, onShortcuts } = props
	const { preferences } = usePreferences()

	const search = useCallback(
		function (evt: MouseEvent, service: TrackSearch["service"]) {
			// Don't also copy the track, which clicking the row does.
			evt.stopPropagation()
			const payload: TrackSearch = {
				service,
				artist: track.artist,
				title: track.title,
			}
			electron.send("search-track", payload)
		},
		[track.artist, track.title],
	)

	return (
		<div
			className={classnames(css.services, className)}
			onContextMenu={function (evt) {
				evt.preventDefault()
				evt.stopPropagation()
				onShortcuts()
			}}
		>
			{shortcuts(preferences).map(({ id, name }) => (
				<button
					key={id}
					type="button"
					title={`Find on ${name}`}
					onClick={(evt) => search(evt, id)}
				>
					<ServiceIcon service={id} />
				</button>
			))}
		</div>
	)
}
