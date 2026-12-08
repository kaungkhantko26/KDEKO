# Student Mode

Student Mode is an optional workspace in KDEKO for university students. It adds a study dashboard with a synced Pomodoro timer, an assignment tracker, and controllers for PDFs and presentations. You can choose, customize, duplicate and switch between academic profiles: General, Medical, Computer Science, or a custom one.

Everything is stored locally on your Mac, in KDEKO's own database (`~/Library/Application Support/KDEKO/kdeko.db`), and works without internet. External resources such as Google Scholar or PubMed are only links you choose to open.

## Status

| Feature | Phase | Status |
| --- | --- | --- |
| Academic profiles: create, edit, duplicate, delete, switch, from templates | 1 | Implemented, automated tests |
| Student dashboard (phone, tablet, desktop; light and dark) | 1 | Implemented, checked in the browser |
| Study timer: Pomodoro, custom durations, pause, resume, reset, skip, synced across devices, history, daily and weekly stats | 1 | Implemented, automated tests |
| Assignment tracker: subjects, priorities, deadlines, countdown, done, reminders | 1 | Implemented, automated tests. Mac notifications need manual testing |
| PDF controller: next and previous page, zoom, full screen, scroll, open study materials (Preview, Adobe Acrobat, Skim, PDF Expert, browsers) | 1 | Implemented. The commands sent are covered by tests; their effect in each app needs manual testing |
| Presentation controller: next and previous slide, start, end, presentation timer (Keynote, PowerPoint, browser slides) | 1 | Implemented. Same as the PDF controller |
| Research links per profile (Google Scholar, PubMed, and your own bookmarks) | 1 | Implemented as links |
| Integration manager: each integration's availability, permissions and actions | 1 | Implemented |
| Focus Mode (study apps, Do Not Disturb, distracting apps) | 2 | Planned |
| Anki through AnkiConnect, OSCE station timer, anatomy app shortcuts, medical terminology, medical research | 2 | Planned |
| IDE controller, Git dashboard, Docker, local ports, terminal macros, code snippets | 3 | Planned |
| API testing, database controller, Zotero, deeper analytics, profile import and export, community templates | 4 | Planned |

Nothing in the "Planned" rows exists yet, and KDEKO doesn't show it as available.

Medical features are for studying only. KDEKO does not diagnose, recommend treatment or store patient records, and you should not enter patient-identifiable information.

## Using Student Mode

1. Open **Student** in the sidebar, on the Mac or on a paired iPhone or iPad.
2. Pick a profile from the menu at the top, or use **New profile** to start from a template.
3. Start the timer. Every connected device shows the same timer, and the Mac posts a notification when a session ends.
4. Add assignments with a due date, subject and priority. KDEKO shows the time left and can remind you before the deadline.
5. Open a PDF or slides on the Mac, then use the controller on your phone to move through pages or slides.

### Permissions on macOS

- **Accessibility:** the PDF and browser-slide controls press keys and click menu items. macOS asks once.
- **Automation (Keynote, Microsoft PowerPoint, System Events):** the presentation controller uses each app's scripting support. macOS asks the first time for each app.
- **Notifications:** timer and deadline alerts appear as KDEKO notifications.

### Who can change what

- Any paired device can run the timer, add and edit assignments, use the controllers, and edit profile names, timer settings and links.
- **Study materials** (local files) can only be added or changed on the Mac. This follows the rule KDEKO already applies to file-path buttons. A paired device can open materials that are already set up, but not point KDEKO at new files.
- Deleting a profile or an assignment asks for confirmation first.

## Troubleshooting

- **The PDF or slide buttons do nothing:** give KDEKO Accessibility access in System Settings → Privacy & Security → Accessibility, and make sure the document is open in the app selected on the controller.
- **Keynote or PowerPoint says it isn't allowed:** allow KDEKO to control it in System Settings → Privacy & Security → Automation.
- **No notifications:** turn on notifications for KDEKO in System Settings → Notifications.
- **The timer looks different on two devices:** each device corrects for clock differences using the Mac's time. Reopening the page always loads the Mac's current state.

## Known limitations

- PDF and presentation controls send commands to the app on the Mac; they can't read back the current page or slide number.
- Menu-based controls for Preview use English menu names, with a keyboard fallback when the Mac uses another language.
- Browser slides (for example Google Slides) are controlled with arrow keys, so the browser window must be in front.
- Reminders run while KDEKO is running on the Mac. A deadline that passes while KDEKO is closed is shown as overdue the next time it opens; no notification is sent for it.

## Architecture

Student Mode is a separate module that adds routes and live messages to the existing server. It doesn't change the deck, pairing or other features.

| Part | Where | What it does |
| --- | --- | --- |
| Shared schemas | `shared/student.ts` | Validation for academic profiles, timer settings, assignments and live messages. The browser and the server use the same schemas |
| Templates | `server/src/student/templates.ts` | General, Medical, Computer Science and Custom, defined as data |
| Integrations | `server/src/student/integrations.ts` | A registry. Each integration declares an id, name, platforms, permissions, actions, settings, how to check if it's available, and its errors |
| Native actions | `server/src/student/native.ts` | Builds the AppleScript and key presses for each controller action. Only fixed, validated actions run |
| Timer | `server/src/student/timer.ts` | The Mac keeps the timer's state and broadcasts it, so all devices stay in step. The state survives a restart |
| Persistence | `server/src/student/store.ts` | New tables in KDEKO's local SQLite database |
| Routes | `server/src/student/routes.ts` | `/api/student/*`, behind KDEKO's existing pairing and network checks |
| Web | `web/src/student/*` | The dashboard and its widgets, built from KDEKO's existing components and Notion-style theme |

### Adding a discipline

Add an entry to `TEMPLATES` in `server/src/student/templates.ts` with an id, name, description, widgets, timer defaults and links. The dashboard and profile editor read templates from the server, so no UI changes are needed. New widget types do need a component in `web/src/student/`.

### Adding an integration

Add an `Integration` to `server/src/student/integrations.ts`. Each one includes:
- an `available()` check, which must not throw (for example, whether its app is installed);
- the permissions it needs;
- its actions, as a fixed list;
- a `run(action, options)` function that only accepts those actions.

The integration manager lists it automatically, and an integration that isn't available is shown as such instead of failing.

## Development plan

1. **Phase 1, foundation (this release):** profiles, dashboard, timer, assignments, PDF and presentation controllers, research links and the integration manager.
2. **Phase 2, medical:**
   - Anki through AnkiConnect, which runs on `localhost:8765` when installed: show the current card, reveal the answer, Again, Hard, Good and Easy, review counts and deck switching, with keyboard shortcuts as a fallback.
   - OSCE stations: preparation, examination and rest countdowns, alerts, custom names and history.
   - Anatomy apps: detected, not assumed to be installed.
   - Medical terminology list with CSV export.
   - PubMed and Scholar shortcuts.
3. **Phase 3, computer science:**
   - IDE controller for VS Code, using the `code` CLI and shortcuts.
   - Git dashboard for repositories you approve; actions that can't be undone ask first.
   - Docker: build on KDEKO's existing Docker support.
   - Listening ports, and stopping their processes after confirmation.
   - Terminal macros, using KDEKO's existing approval model for commands.
   - Snippet library that copies to the Mac's clipboard.
4. **Phase 4:**
   - API tester: requests to anything except `localhost` need explicit approval, and credentials are stored in the macOS Keychain.
   - SQLite controller, read-only by default; PostgreSQL and MySQL are optional.
   - Zotero through its local connector.
   - Analytics, profile import and export, and community templates.
