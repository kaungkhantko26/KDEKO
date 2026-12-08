# Security

KDEKO can run commands on your Mac, so it treats every network request as untrusted until it's proven otherwise.

## Threat model

| Threat | Mitigation | Test |
|---|---|---|
| Someone on the internet reaching the server | Only loopback and private LAN addresses are served; KDEKO never configures port forwarding | `only private and loopback addresses…` |
| Another device on the same Wi-Fi | Local network access is not authentication. Devices must pair with a single-use code (10-minute expiry) or host approval | `LAN clients without a session…`, `pairing issues…` |
| Guessing the pairing code | 5 attempts per minute per address, constant-time comparison, single use | `pairing codes cannot be brute-forced` |
| A malicious website in your browser (CSRF) | Same-origin check on every request and socket; state changes need an `X-KDEKO` header, which forces a CORS preflight that is never answered; SameSite=Strict cookie | `cross-origin…`, `state-changing requests…` |
| DNS rebinding | `Host` must be localhost, this Mac's name, or one of its IP addresses | `unknown Host headers…` |
| A paired device running arbitrary code | Buttons run by id; the action always comes from stored config. **Editing the deck is Mac-only by default**: a device that could edit buttons could chain "open Terminal" with keystrokes. With editing allowed (Settings → Security), terminal commands and file paths, including inside macros and imports, still can only be added or changed on the Mac | `devices can only press buttons…`, `devices cannot add commands…`, `buttons marked…` |
| A device impersonating the host or another device | Runs, stop rights and rate limits are tied to the device id, never its self-chosen name; logs show name and id | `a device named "host"…` |
| Argument injection | Zod validates every input; container names can't start with `-`; URLs are http(s) only; Docker gets `--` before names | `input validation…` |
| Stolen or lost phone | Revoke it under Devices: the session and any open socket end immediately. Tokens are stored only as SHA-256 hashes | `revoking a device…` |
| XSS or UI breakage from stored data | React escaping, strict Content-Security-Policy, no inline scripts, `frame-ancestors 'none'`; icon names only resolve to real icons, so a hostile name can't crash the deck | `security headers are sent` |
| Vulnerable dependencies | `npm audit --audit-level=high` blocks CI and releases; Dependabot opens weekly update PRs; GitHub Actions are pinned to commit SHAs | CI |
| Path traversal | Static files are served only from the web build folder; app icons are looked up by name in the installed-apps list, never by path | `static files cannot escape…`, `app icons and artwork…` |
| Quitting or killing arbitrary processes | Only apps in the live Dock list can be switched or quit; the pid is checked again by the native helper; force quit needs explicit confirmation | `only open Dock apps…` |
| Data loss from storage cleaning | A fixed list of locations, never a path from the client; only folders apps recreate (caches, logs, build data); Downloads is review-only; the Trash only from the Mac; confirmation required; folders are emptied, not removed, and symlinks are never followed. Tests run with a fake home folder | `storage cleaning is limited…` |
| Someone watching the capture stream | Only the Mac (host) can share; only paired devices can watch; signaling is relayed only between the sharer and devices that asked to watch, never device to device; payloads are size-checked. Video is encrypted (DTLS-SRTP) and peer-to-peer on the LAN, with no STUN or TURN servers | `live capture…` |
| Student Mode | Every `/api/student` route requires pairing and validates input with shared schemas. The PDF and presentation controllers run only fixed AppleScript chosen from enums, and request values are never inserted into scripts. Study materials (local file paths) can only be added or changed on the Mac. Links must be http(s). All data stays in the local database, with no telemetry | `student.test.ts` |
| A tampered update | Updates come only from the configured GitHub repository over HTTPS; the DMG must match its published SHA-256 and pass `codesign --verify --strict`; when the installed app has a Team ID, the update must have the same one. A failed install restores the previous version | manual |
| Destructive buttons pressed by accident | "Ask before running" is enforced by the server, not just the UI | `buttons marked…` |

The **host** is a browser on the Mac itself using `localhost`. It can manage devices and approve commands. Any program running on the Mac can reach `localhost`, so KDEKO assumes local software is trusted, as macOS does.

Run the tests with `npm test`. CI and the release workflow run them on every change.

## Known limitations

- **No HTTPS on the LAN.** Traffic between phone and Mac is unencrypted HTTP on your local network. Someone who can sniff your Wi-Fi could read button presses or steal a session cookie. Use a trusted network. Local HTTPS is planned.
- Paired devices can run every button you configured, including approved terminal commands. Pair only devices you trust, and use "Ask before running" for anything destructive.
- If you allow devices to edit the deck, treat every paired device as having full control of your Mac: keyboard-shortcut and app buttons can be combined to type and run commands.
- Actions run as your macOS user, with whatever Accessibility and Automation permissions you have granted to KDEKO.

## Reporting a vulnerability

Please report security issues privately through GitHub's **Report a vulnerability** button on the repository's Security tab, not in a public issue.
