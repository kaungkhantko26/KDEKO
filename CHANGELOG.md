# Changelog

## 0.1.9
- YouTube is detected again in Safari: a window without tabs, such as Settings or Downloads, no longer stops KDEKO from reading the others.
- If a browser can't be read for another reason, KDEKO writes it to its log instead of hiding it.

## 0.1.8
- macOS now keeps KDEKO's Accessibility and Automation permissions across updates: releases are signed with KDEKO's own certificate, instead of a new ad-hoc signature each time. After updating from 0.1.7, allow Accessibility once more; after that it stays.
- Updates only install if they're signed with that same certificate.
- The update window shows a tidy "What's new" list. The "Updating KDEKO" window has the app icon, the two versions, a real download progress bar and the current step.
- If Safari or Chrome blocks KDEKO from reading YouTube, the Dynamic Island and the Music page say so, with an Open Settings button.

## 0.1.7
- **Dynamic Island** for the Mac: a black pill at the top centre of the screen (around the notch on MacBooks). Collapsed, it shows the cover and level bars; on hover it expands:
  - what's playing, with progress, previous, play/pause and next;
  - a switcher when Music, Spotify and YouTube are all open;
  - **Deko**, a pixel pet you can pet;
  - lock screen and open KDEKO buttons.
  
  It also shows a "Welcome back" unlock animation, and an alert with **Update** when a new version is out. Turn it off in the menu bar menu (**Show Dynamic Island**).
- **YouTube** in Safari, Chrome, Edge, Brave or Arc is now a music source (title and channel). With "Allow JavaScript from Apple Events" turned on in the browser, it also gets play state, seeking, volume and next; otherwise media keys are used.
- The Music page can switch between sources.

## 0.1.6
- **Music** page: a full controller for Music or Spotify on the Mac. It shows cover art and the song, and has a seek bar, previous, play/pause and next, shuffle, repeat (off, all or one; Spotify only has on or off), a volume slider for the music app, and your playlists. Works from the Mac, iPhone and iPad.

## 0.1.5
- The Playlists button on the Now Playing card has its own space, so it's visible on phones instead of covering the song title.
- When a button is blocked because KDEKO can't press keys yet, KDEKO asks macOS for Accessibility permission straight away, opening System Settings at the right place. **Settings → Permissions** shows whether it's allowed and has an **Allow…** button.
- **Run Shortcut** button action: runs a shortcut from the Shortcuts app. Use it for Focus: a shortcut with **Set Focus**, and **Share across devices** turned on, switches Focus on the Mac, iPhone and iPad together. Like terminal commands, shortcuts can only be added on the Mac.

## 0.1.4
- Playlists: browse Music playlists and their songs, and play one in order, shuffled or from a chosen song. Save Spotify playlist and album links and play them the same way.

## 0.1.3

### Added
- **Student Mode** (phase 1): academic profiles from templates (General, Medical, Computer Science, Custom) that you can customize, duplicate and switch between.
  - A study timer synced across devices, with history and statistics.
  - An assignment tracker with reminders.
  - PDF and presentation controllers, with a presentation timer.
  - Research links, and an integration manager that shows what's available on this Mac.

### Removed
- Capture (capture-card viewing) and the CapPS deck controls, both unreleased.

## 0.1.2
- Home Screen apps on iPhone and iPad reload themselves when the Mac updates.
- An update banner on every device, with **Update on Mac**.
- **Reload** in Settings.

## 0.1.1
- Memory overview and **Free up memory** on the Apps page.
- Storage page.
- Styled DMG installer.

## 0.1.0
- First release: Mac app, deck, pairing, monitoring, in-app updates.
