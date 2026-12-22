# <img src="./screens/icon.png" width="44" height="44" align="absmiddle" alt="" /> NTS Sidekick

[NTS Radio](https://www.nts.live) in your menu bar or taskbar. Click `1` or `2` and it
plays. No browser tab, no window in the way.

**[Download for Mac and Windows](https://github.com/ilovemygirlsmind/nts-sidekick/releases/latest)**

> [!NOTE]
> This is a fork of [NTS Desktop](https://github.com/romeovs/nts-desktop), designed and
> built by **[Romeo Van Snick](https://github.com/romeovs)** after an idea from
> **[tedigc](https://github.com/tedigc)**. I didn't create the original. If you run into a
> bug in this version, please [report it here](https://github.com/ilovemygirlsmind/nts-sidekick/issues).

## Mac

<img src="./screens/readme-mac.webp" width="100%" alt="In the Mac's menu bar, clicking 1 and then 2 plays them, and the song playing shows next to them. Clicking the NTS logo opens the player." />

[Download the .dmg](https://github.com/ilovemygirlsmind/nts-sidekick/releases/latest), open it and drag the app to `Applications`. macOS blocks it
the first time, as the app isn't signed: go to `System Settings > Privacy & Security` and
click `Open Anyway`. The app tells you when there's a new version.

## Windows

<img src="./screens/readme-windows.webp" width="100%" alt="The same in the Windows taskbar, with the song playing in a box above the clock." />

[Download the .exe](https://github.com/ilovemygirlsmind/nts-sidekick/releases/latest) and run it. If Windows warns you, as the app isn't signed,
choose `More info > Run anyway`. Then drag `1`, `2` and the NTS logo out from behind the
`^` arrow, so they stay in view. It updates itself.

## What it does

<img src="./screens/readme-mixtapes.webp" width="49.3%" alt="On a Mac: turning the dial through the Infinite Mixtapes and swiping sideways to NTS 1 and NTS 2, with the menu bar changing along" /> <img src="./screens/readme-tracklist.webp" width="49.3%" alt="On Windows: clicking the song above the taskbar to open its show's tracklist, and scrolling through the songs played before" />

- **Live radio.** Click `1` or `2` to play, and again to stop. Click the NTS logo to open
  the player, and swipe sideways to switch channels.
- **The tracklist.** Swipe up in the player for the song playing and the ones before it.
  On Windows the song also sits above the taskbar. On a Mac, turn on `Show Song in Menu
  Bar` in the NTS logo's menu.
- **Infinite Mixtapes.** Swipe to the third card and scroll to turn the dial.

## Features

<table>
<tbody><tr>
<td width="50%" valign="top">
<img src="./screens/feature-covers.webp" width="100%" alt="On a Mac: pointing at the cover in the menu bar shows it larger, and clicking the song opens the tracklist with the cover next to it" /><br />
<b>Cover art</b><br />
Turn on <code>Cover Art</code> in the NTS logo's menu to see the song's cover in the tracklist, and in the menu bar or above the taskbar.
</td>
<td width="50%" valign="top">
<img src="./screens/feature-services.webp" width="100%" alt="Right-clicking a track and swapping YouTube for SoundCloud in a small grid of icons" /><br />
<b>Your music services</b><br />
Like a song? The buttons next to it look it up on your favorite services. Right-click them to pick your own three, or right-click the song for all of them and its lyrics.
</td>
</tr></tbody>
<tbody><tr>
<td width="50%" valign="top">
<img src="./screens/feature-archive.webp" width="100%" alt="On Windows: dragging a show's link onto the player, which plays the show" /><br />
<b>Shows from the archive</b><br />
Drag a show's link from <a href="https://www.nts.live">nts.live</a> onto the player. Or copy it, right-click the NTS logo and pick <code>Play Copied Show Link</code>.
</td>
<td width="50%" valign="top">
<img src="./screens/feature-buttons.webp" width="100%" alt="The 1 and 2 moving from the Windows taskbar to a floating box, and back" /><br />
<b>Buttons by the song</b> (on Windows)<br />
<code>Channel Buttons &gt; Floating</code> moves <code>1</code> and <code>2</code> out of the taskbar.
</td>
</tr></tbody>
</table>

Everything else is in the NTS logo's right-click menu.

**Logging in** is optional. With an [NTS Supporter](https://www.nts.live/supporters)
account you also see the songs on NTS 1 and 2: right-click the NTS logo and pick
`Log in to get live tracks...`. Your login is kept encrypted on your computer.

<details>
<summary><b>Keyboard shortcuts</b></summary>

<br />

| Press | To |
| --- | --- |
| `ctrl + N` on a Mac, `ctrl + alt + N` on Windows | Open or close the player, from anywhere |
| `←` `→` | Switch between channels |
| `space` | Play or stop |
| `1` `2` | Play or stop that channel |
| `↑` `↓` | Turn the dial on the mixtapes, or change the volume elsewhere |
| `+` `-` | Change the volume |
| `T` | Open the tracklist |
| `C` | Open the chat |
| `esc` | Close the tracklist, then the player |
| `⌘Q` on a Mac, `ctrl + Q` on Windows | Quit |

</details>

<details>
<summary><b>More tips</b></summary>

<br />

- While a mixtape plays, its icon is in the menu bar or taskbar. Right-click it to stop
  the mixtape.
- On Windows with a mouse, drag a card sideways to switch channels, and scroll down on a
  show for its tracklist.
- `Colorless Menu Bar`, or `Colorless Icons` on Windows, shows what's playing in white or
  black instead of red.
- On Windows, drag the song's box where you like it, or right-click it to find the song on
  a music service.
- Covers are looked up by name on Deezer and MusicBrainz. Discogs knows more rarities: pick
  `Cover Art > Get a Discogs Token...`, generate one there, copy it and pick `Use Copied
  Discogs Token`.

</details>

## Credits

Designed and built by **[Romeo Van Snick](https://github.com/romeovs)** as
[NTS Desktop](https://github.com/romeovs/nts-desktop), after
**[tedigc](https://github.com/tedigc)**'s
[nts-desktop-app](https://github.com/tedigc/nts-desktop-app). This fork, with the ➀ and ➁
buttons, the track ID options, Infinite Mixtapes, Windows functionality, and extra
controls, is created and looked after by
**[ilovemygirlsmind](https://github.com/ilovemygirlsmind)**.

Free, unofficial and not affiliated with NTS. [MIT license](./LICENSE), copyright Romeo
Van Snick. To build it yourself, see [Development](./docs/development.md).
