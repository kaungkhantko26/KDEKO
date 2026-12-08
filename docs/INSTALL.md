# Installing KDEKO

KDEKO runs on your Mac. Your phones and tablets connect to it through their web browser on the same Wi-Fi. Nothing needs to be installed on them.

**Requirements:** macOS 13 Ventura or later, on Apple silicon or Intel.

## 1. Install the app

1. Download `KDEKO-<version>-arm64.dmg` (Apple silicon) or `KDEKO-<version>-x86_64.dmg` (Intel) from the [Releases](../../releases) page.
2. Open the DMG and drag **KDEKO** into **Applications**.
3. Open KDEKO from Applications. The KDEKO window opens, with a Dock icon and a grid icon in the menu bar. Closing the window keeps KDEKO running in the menu bar so your phones stay connected; quit with ⌘Q.

**The first time you open it**
- **Notarized releases** (signed with a Developer ID): macOS shows "KDEKO is an app downloaded from the Internet. Apple checked it for malicious software and none was detected." Click **Open**.
- **Unsigned builds** (no Developer ID configured): macOS refuses to open it. Go to System Settings → Privacy & Security, scroll to the message about KDEKO, click **Open Anyway** and confirm. You only need to do this once.

> Release DMGs include their own Node.js. If you built the app yourself without `NODE_BINARY`, install Node.js 22.5 or later first (`brew install node`, or the installer from nodejs.org).

## Updating

KDEKO checks GitHub Releases once a day; turn this off in the menu bar menu. To check now, choose **KDEKO → Check for Updates…** (also in Settings → About). An update downloads the DMG for your Mac, checks it against the published SHA-256 checksum and its code signature (it must come from the same developer as the installed copy), replaces the app and relaunches. Your profiles and paired devices are kept, and phones reconnect automatically. If anything fails, the installed version is left untouched.

Updates need the GitHub repository's releases to be public.

## 2. Connect a phone or tablet

1. Make sure the phone is on the same Wi-Fi network as the Mac.
2. In the menu bar, choose KDEKO → **Connect a Device…**
3. Scan the QR code with the phone's camera. It pairs automatically.
   Or open the address shown (e.g. `http://192.168.1.10:8080`) and type the 6-digit code.
4. Install it as an app: on iPhone or iPad, tap Share → **Add to Home Screen**; on Android, use the browser menu → **Add to Home screen**. It opens full screen with the KDEKO icon. The Home Screen app keeps its own sign-in, so pair once more inside it.

Phones can press buttons but can't edit the deck until you turn on **Settings → Security → Let paired devices edit the deck** on the Mac. Only do that for devices you fully trust.

Lost the code? Choose **New code**. Codes work once and expire after 10 minutes. You can also tap **Ask the host to approve** on the phone and approve it on the Mac.

## 3. Grant macOS permissions

macOS asks the first time a button needs a permission. To set them up in advance:

| Feature | Permission | Where |
|---|---|---|
| Keyboard shortcuts, brightness, lock screen, media keys | Accessibility | System Settings → Privacy & Security → Accessibility → enable **KDEKO** |
| Quit or switch apps, Now Playing for Music and Spotify | Automation | Approve the prompt the first time; manage under Privacy & Security → Automation |
| Storage sizes for Downloads | Files and Folders | Allow the prompt the first time you open Storage |
| Phones connecting | Local Network | Allow the prompt; if it was denied, enable KDEKO under Privacy & Security → Local Network |

If a button shows "macOS blocked this", the Accessibility toggle is missing. Turn it off and on again after updating KDEKO.

## 4. Everyday use

The menu bar icon is filled while KDEKO is running.

- **Open Control Deck** (⌘O): edit buttons, pages and profiles.
- **Network Addresses**: click an address to copy it.
- **Start at Login**: launch KDEKO when you log in. This works best once the app is in Applications.
- **Show Server Log** and **Restart Server**: for troubleshooting.

If the server crashes, KDEKO restarts it automatically. If it crashes repeatedly, the icon becomes a warning triangle and **Show Server Log** shows why.

## Firewall

If the macOS firewall is on, allow incoming connections for KDEKO when asked. If phones can't connect, check System Settings → Network → Firewall → Options.

KDEKO only answers devices on private network addresses (home and office LANs). It never opens ports on your router. Don't set up port forwarding to it.

## Changing the port

Settings → **Server** → Port, then choose **Restart Server** from the menu bar. If the port is busy, KDEKO uses the next free one and shows it in the menu.

## Uninstalling

1. Quit KDEKO from the menu bar and drag it from Applications to the Trash.
2. To remove your profiles, paired devices and logs, delete:
   - `~/Library/Application Support/KDEKO`
   - `~/Library/Logs/KDEKO`
3. Remove KDEKO from System Settings → Privacy & Security → Accessibility.

## Building from source

```bash
npm ci
npm run build && npm test
npm run package:mac          # → build/KDEKO.app and build/KDEKO-<version>-<arch>.dmg
```

| Variable | Effect |
|---|---|
| `NODE_BINARY=/path/to/node` | Bundle a standalone Node (the nodejs.org build, not Homebrew's) |
| `ARCH=x86_64` | Build for Intel |
| `CODESIGN_IDENTITY="Developer ID Application: …"` | Sign with hardened runtime instead of ad-hoc |
| `NOTARY_PROFILE=<name>` | Notarize and staple the DMG (`xcrun notarytool store-credentials` first) |

Releases are built by `.github/workflows/release.yml` when a `v*` tag is pushed. Its header lists the optional signing secrets.
