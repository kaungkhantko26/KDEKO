# KDEKO

**Your device. Your control.** A local-first control deck: turn any phone or tablet on your Wi-Fi into a customizable button panel for your Mac. No cloud, no account, no app to install.

## Install

**[⬇ Download KDEKO for Mac](https://kdeko.kaungkhantko.top/)**: open the DMG and drag KDEKO into Applications. KDEKO opens as a normal Mac app with its own window, and stays in the menu bar when the window is closed. On iPhone and iPad, open the address KDEKO shows and choose **Add to Home Screen** to get it as an app. Updates install from inside the Mac app (KDEKO → Check for Updates).

Download the DMG from Releases and drag KDEKO into Applications. See **[docs/INSTALL.md](docs/INSTALL.md)** for setup, permissions and troubleshooting, and **[SECURITY.md](SECURITY.md)** for the threat model.

## Run from source

Requires Node 22.5+ (uses the built-in `node:sqlite`) and macOS.

```bash
npm install
npm run build   # builds the web app into web/dist
npm start       # starts the server on port 8080 (or the next free port)
```

Open `http://localhost:8080` on the Mac, go to **Devices**, and scan the QR code with your phone, or open the printed LAN URL and enter the 6-digit code.

Development: `npm run dev:server` and `npm run dev:web` (Vite on :5173, proxying to the server).

```bash
npm test             # security test suite (build the web app first)
npm run package:mac  # menu bar app + DMG in build/
```

## macOS permissions

KDEKO asks for **Accessibility** the first time a button needs to press keys (brightness, shortcuts, lock, PDF and slide controls). **Settings → Permissions** shows whether it's allowed. Since 0.1.8, releases are signed with KDEKO's own certificate, so macOS keeps this permission across updates. Coming from 0.1.7 or earlier, allow it once more.

**Focus on iPhone and iPad:** make a shortcut in the Shortcuts app with the **Set Focus** action, add a **Run Shortcut** button for it, and turn on **Share across devices** in System Settings → Focus. One tap then switches Focus on every device.

- **Keyboard shortcuts, brightness, lock screen and media keys** need Accessibility access for the app that runs KDEKO (Terminal, iTerm, …): System Settings → Privacy & Security → Accessibility.
- **Quit / switch app** may prompt for Automation access the first time.
- **Media keys** use a small Swift helper compiled on first use (needs Xcode Command Line Tools). Without it, KDEKO falls back to controlling Spotify or Music.

## Security model

- Only clients from loopback and private LAN ranges are served. Requests with an unknown `Host` header (DNS rebinding) or a foreign `Origin` are refused.
- The **host** is a browser on this Mac using `localhost`. Every other device must pair, with a single-use code (expires after 10 minutes) or by host approval. Devices get an HttpOnly, SameSite=Strict session cookie. Only its hash is stored.
- Buttons run by id. The action always comes from stored configuration, never from the client.
- **Terminal commands and file paths are host-approved**: paired devices can rearrange or duplicate existing ones but cannot add or change them.
- Pairing, approval requests and action runs are rate-limited. All input is validated with Zod. Every action is logged locally (Settings → Activity log).
- Devices can be revoked at any time from **Devices**, which closes their live connection immediately.

## Data

Stored in `~/Library/Application Support/KDEKO/kdeko.db` (override with `KDEKO_DATA`). Profiles can be exported and imported as JSON from Settings.

## Structure

```
shared/schema.ts      Zod schemas + types shared by server and web
server/src/index.ts   Fastify server: guards, REST API, WebSocket, stats
server/src/auth.ts    sessions, pairing codes, approval requests, rate limits
server/src/actions.ts macOS actions (open, AppleScript, Swift media keys, zsh)
server/src/db.ts      SQLite storage (devices, profiles, settings, logs)
web/src/              React + Zustand + Tailwind UI (minimal Notion-style theme)
macos/                Swift menu bar app, media-key helper, icon renderer, Info.plist
scripts/              package-macos.sh: app bundle, signing, DMG, notarization
test/                 security test suite (node:test against a live server)
.github/workflows/    CI on every push; DMG releases on v* tags
```

## Macros, Docker and monitoring

- **Macros**: a button can run up to 30 steps in order, with a wait after each step. You choose whether a failed step stops the macro. The tile shows "Step 2 of 5"; tap it again to stop. Stopping also ends any processes a terminal step started.
- **Stopping**: long terminal commands and Docker operations can be stopped the same way.
- **Docker**: buttons can start, stop, restart or toggle a container. Container names are validated so they can't be passed as CLI flags. **Monitor** lists all containers; the host can start, stop and restart them there. Needs Docker Desktop (or another `docker` CLI) running.
- **Monitor**: CPU, memory, download and upload with 3-minute sparklines (hover or touch for a readout), plus uptime, load average, storage and the WebSocket round-trip time. Stats are only collected while a page is watching.
- Terminal commands and file paths inside macro steps follow the same host-approval rule as single buttons.

## Apps and Now Playing

- **Dynamic Island** (Mac app): a pill at the top centre of the screen that expands on hover.
  - Shows what's playing in Music, Spotify or YouTube, with controls and a source switcher.
  - **Deko**, a pixel pet: move the pointer over it or click to pet it; it gets sleepy when ignored.
  - Lock screen and open KDEKO buttons, an unlock animation, and update alerts.
  - Turn it off with **Show Dynamic Island** in the menu bar menu.
- **YouTube**: videos in Safari, Chrome, Edge, Brave or Arc count as a music source. For play state, seeking and volume, turn on **Allow JavaScript from Apple Events** in the browser: Safari's Develop menu, or View → Developer in Chrome-based browsers. Without it, KDEKO shows the title and uses media keys.

- **App picker**: "Open app", "Switch to app" and "Quit app" buttons pick from the apps installed on the Mac, searchable and shown with their real icons. Buttons can use an app's own icon (`app:<Name>`). Icons are rendered once on the Mac by a small Swift helper and cached in the data folder.
- **Now Playing card**: a wide tile showing what Music or Spotify is playing, with progress and previous / play-pause / next. Music cover art is read locally; Spotify art is online-only, so the card shows the Spotify icon instead. KDEKO only checks players that are running, and only while a card is on screen. The first time, macOS asks to let KDEKO control Music or Spotify.
- **Music page**: the full controller. It shows what's playing, with a seek bar, play/pause, previous and next, shuffle, repeat, the music app's volume, and the playlist browser.
- **Playlists**: the list button on the Now Playing card opens a playlist browser for the app you choose.
  - **Music:** lists every playlist, with its songs. Play a playlist in order, shuffled, or starting from any song.
  - **Spotify:** its Mac app doesn't let other apps list playlists, so you save playlist or album links once (Share → Copy link) and play them from there, in order or shuffled.

## Open apps and storage

- **Apps** lists what's open in the Dock, with real icons and the app in front marked. Switch to it, Quit it (like ⌘Q, so it can ask to save) or Force quit it (after a confirmation). Only Dock apps can be targeted: requests for any other process ID are refused.
- **Storage** shows free space and what's using it: Trash, app caches, logs, Xcode build data, the npm cache and Downloads. It can clean the items apps recreate themselves, after a confirmation. Downloads are never deleted. Emptying the Trash is permanent, so it only works from the Mac itself. The size scan runs in the background and is cached for 5 minutes.

## Student Mode

An optional study workspace with academic profiles (General, Medical, Computer Science, Custom), which you can create from templates, customize, duplicate and switch between.
- **Study timer:** a Pomodoro timer kept in sync on every device, with history and daily and weekly statistics.
- **Assignments:** deadlines, priorities and reminders.
- **Controllers:** for PDFs (Preview, Acrobat, Skim, PDF Expert, browsers) and presentations (Keynote, PowerPoint, browser slides), with a presentation timer.
- **Research links.**

It's all stored locally and works offline. See [docs/STUDENT_MODE.md](docs/STUDENT_MODE.md) for setup, permissions, the architecture, and what is planned (Anki, OSCE stations, IDE, Git and more).

## Not built yet (PRD phase 5)

Local HTTPS, Windows/Linux, plugin SDK, OBS and home automation integrations.
