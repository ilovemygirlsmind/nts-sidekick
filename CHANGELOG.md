# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

# [Unreleased]

## Fixed

- On Windows, the box with the song and the buttons stays on top of other windows. It
  could end up behind them, mostly with a taskbar that hides itself

# [0.5.5]

## Changed

- Right-clicking a song in a tracklist opens the same menu as the song in the menu bar or
  above the taskbar. To pick which music services have a button, right-click the buttons
- On Windows, `Channel Buttons > Below the Song` is now called `Floating`

# [0.5.4]

## Fixed

- On Windows, the box with the song changes smoothly when you switch channels: it glides
  to its new size and fades to the new song, instead of jumping. The cover comes in
  together with the song when it's found quickly

# [0.5.3]

## Fixed

- On Windows, with `1` and `2` below the song, the player sits right above them, with no
  gap left for a song that isn't there. When a song comes or goes, the player moves up or
  down with it

# [0.5.2]

## Added

- WhoSampled is one of the services to find a song on, to see what it samples

## Changed

- Picking which music services have a button in the tracklist is simpler: right-click a
  track and click their icons. The buttons are in the order you pick them, and with three
  picked, another one takes the last place

## Fixed

- On a Mac, the cover, the song, `1` and `2` stay where you drag them in the menu bar.
  The cover moved back with every new song

# [0.5.1]

## Added

- Right-click a track in the tracklist to pick which music services have a button
  there, and drag them into order: up to three of Spotify, Apple Music, YouTube,
  YouTube Music, SoundCloud, Bandcamp and Discogs
- `Cover Art` in the menu shows the song's cover in the tracklist, and with the song in
  the menu bar or (on Windows) above the taskbar. It's off until you turn it on, as it
  looks songs up on Deezer and MusicBrainz, and on Discogs if you add your own token
- `Find on Apple Music`, `YouTube Music` and `SoundCloud`, next to Spotify and the others
  in the menu
- `Open Shop...` in the menu opens the NTS shop
- `Play Copied Show Link` is in the Mac menu too

## Changed

- The controls and tracks tab on a show lines up with the show's name

# [0.5.0]

## Added

- A Mac download, with everything the Windows version has had since 0.3.0: the
  Infinite Mixtapes and their dial, `1` and `2` buttons, and the song playing, all in
  the menu bar
- The Mac app tells you when there's a new version, and downloads it with a click
- `Colorless Menu Bar` (on Windows, `Colorless Icons`) in the menu shows what's
  playing in white or black, instead of in red or a mixtape's color

## Changed

- The app is now called NTS Sidekick: it used to share the name NTS Desktop with the
  app it's a fork of. Windows updates to it as usual, and keeps your settings
- Clicking `1` or `2` while it plays stops it, and a right-click opens the player:
  these were the other way around
- The help screen says who made the original app
- The login screen says what logging in is for, whether it worked and what went wrong

## Fixed

- Playing another show from the archive could leave the window empty until the app
  was reloaded
- The app didn't start without a connection, or after changing your NTS password, if
  you were logged in
- Songs only showed up after a restart if you logged in while a channel played

# [0.4.2]

## Changed

- The mixtape button below the song on Windows is now the NTS logo, as in the
  Mac's menu bar: it opens the app and the menu, and shows the mixtape once one
  plays
- The arrows on Windows only show near the sides of the window, as on the Mac

# [0.4.1]

## Changed

- On Windows, one click on the notification about an update installs it and
  restarts, also while it's still downloading

# [0.4.0]

## Added

- On Windows, the 1 and 2 buttons can sit below the song instead of in the tray,
  with one for the Infinite Mixtapes: pick `Channel Buttons` in the menu

# [0.3.1]

## Changed

- On Windows, one click of the mouse wheel turns the mixtape dial one notch,
  whatever the mouse's scroll speed

# [0.3.0]

## Added

- A Windows version, with a strip for the song playing and automatic updates
- A knob to turn the Infinite Mixtapes, and the mixtape's disc on the logo
- Drop an episode link or `.webloc` file anywhere on the window

# [0.2.1]

## Added

- Allow using up and down keys to change volume

# [0.2.0]

## Added

- Allow playing the new SoundCloud show format

# [0.0.15]

## Added

- Tracklist button now also shows on show page and scrolls the show down to
  reveal the tracklist

## Changed

- Keep the tracklist icon above left and right buttons

# [0.0.14]

## Added

- Add intrinsic volume controls (`-` and `+` keys)
- Add volume indicator
- Add preferences helper

# [0.0.13]

## Added

- Add `1` and `2` shortcuts

# [0.0.12]

## Added

- Ignore double click events in tray, making it more responsive to clicks
- Open window when the app activates
- Show channel in the menubar when it is playing
- Add `T` shortcut to open tracklist when window is open

# [0.0.11]

## Added

- Use a custom history file for archive shows.

## Changed

- Changed package name to `nts-desktop` to avoid conflict with
  `nts-desktop-player`
- Fetch archive show info in the shell instead of the client.
