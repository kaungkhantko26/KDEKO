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
| A paired device running arbitrary code | Buttons run by id; the action always comes from stored config. Terminal commands and file paths, including inside macros and imports, can only be added or changed on the Mac itself | `devices cannot add commands…`, `buttons marked…` |
| Argument injection | Zod validates every input; container names can't start with `-`; URLs are http(s) only; Docker gets `--` before names | `input validation…` |
| Stolen or lost phone | Revoke it under Devices: the session and any open socket end immediately. Tokens are stored only as SHA-256 hashes | `revoking a device…` |
| XSS | React escaping, strict Content-Security-Policy, no inline scripts, `frame-ancestors 'none'` | `security headers are sent` |
| Path traversal | Static files are served only from the web build folder | `static files cannot escape…` |
| Destructive buttons pressed by accident | "Ask before running" is enforced by the server, not just the UI | `buttons marked…` |

The **host** is a browser on the Mac itself using `localhost`. It can manage devices and approve commands. Any program running on the Mac can reach `localhost`, so KDEKO assumes local software is trusted, as macOS does.

Run the tests with `npm test`. CI and the release workflow run them on every change.

## Known limitations

- **No HTTPS on the LAN.** Traffic between phone and Mac is unencrypted HTTP on your local network. Someone who can sniff your Wi-Fi could read button presses or steal a session cookie. Use a trusted network. Local HTTPS is planned.
- Paired devices can run every button you configured, including approved terminal commands. Pair only devices you trust, and use "Ask before running" for anything destructive.
- Actions run as your macOS user, with whatever Accessibility and Automation permissions you have granted to KDEKO.

## Reporting a vulnerability

Please report security issues privately through GitHub's **Report a vulnerability** button on the repository's Security tab, not in a public issue.
