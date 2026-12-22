import classnames from "classnames"

import { isWindows } from "./electron"

import css from "./help.module.css"

type Props = {
	hide: boolean
	onHide: () => void
}

export function Help(props: Props) {
	const { hide } = props
	return (
		<div className={classnames(css.help, hide && css.hide)}>
			<p className={css.credit}>
				NTS Sidekick is a fork of NTS Desktop, designed and built by Romeo Van Snick,
				after an idea from nts-desktop-app by tedigc.
			</p>
			<p>
				Press {isWindows ? "Control-Alt-N" : "Control-N"} from anywhere to open or
				close this window.
			</p>
			<p>
				Use the arrows on the side of the window to navigate between the channels.
				<br />
				You can also use the arrow keys
				{isWindows && ", drag a card left or right, or hold Shift and scroll"}.
			</p>
			<p>
				Click the channel number to play or pause the channel.
				<br />
				The spacebar also works.
			</p>
			<p>
				The third card has the NTS Infinite Mixtapes. Scroll or press the up and down
				arrow keys to turn the dial, click an icon to pick a mixtape, and click it
				again (or the header) to play.
			</p>
			<p>
				{isWindows
					? "To play a show from the archive, copy its link, then right-click the NTS icon and pick Play Copied Show Link. You can also drop a link onto this window."
					: "To play a show from the archive, drag the link from your browser to the menubar icon or onto this window. Or copy the link, then right-click the icon and pick Play Copied Show Link."}{" "}
				Its card appears after Infinite Mixtapes.
			</p>
			<p>
				Scroll down on a card, click the tab at the bottom of a show, or press T to
				open the tracklist (and the controls for archive shows). Scroll back up or
				press Esc to return. The buttons on a track search for it on Spotify, YouTube
				or Bandcamp: right-click them to pick others.
			</p>
			<p>
				Click a track in the tracklist to copy the information to the clipboard, or
				right-click it for more.
			</p>
		</div>
	)
}
