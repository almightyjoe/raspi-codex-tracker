# AI-Joe Desktop

Raspberry Pi friendly Codex desktop shell for browsing projects, resuming threads, and supervising live `codex` sessions.

## What it does

- Indexes real Codex sessions from `~/.codex/sessions`
- Uses `~/.codex/history.jsonl` to recover the user prompt trail
- Shows projects and conversations in a left desktop chatbar closer to the Codex desktop flow you requested
- Starts new live `codex` runs from the browser
- Resumes or forks older sessions with the real `codex` CLI
- Saves compact archive capsules per session in `tracker-data/archives`
- Launches live sessions with `-a never -s workspace-write` so routine workspace edits do not ask for confirmation
- Uses a desktop-style layout with a top menu bar, a left chatbar, a center live conversation pane, and a right prompt/workspace inspector
- Includes a launcher icon and browser-open checks for cleaner desktop startup behavior

The archive capsules are intentionally bounded. They save prompt digests, recent message digests, file mentions, and a recent project file manifest with hashes. They do not duplicate the full session transcript or full project code into your tracker storage.

## Run

```bash
cd /home/joe/codex/codex_lx
npm start
```

Then open `http://127.0.0.1:3017`.

## Notes

- Live sessions run through `script` so the browser can talk to the interactive `codex` CLI without extra Node packages.
- Automatic approval here means no approval prompts inside the workspace sandbox. Commands that require broader access will fail rather than stopping for confirmation.
- The UI exposes restart and stop actions. Restart relaunches the local Node process in the background. Stop closes the app until you relaunch it from the desktop shortcut.
- The built-in browser terminal is intentionally simple. It is useful for continuing a conversation, but it is not a full terminal emulator.
- A sample launcher file is included at `raspi-codex-tracker.desktop`, and the installed desktop shortcut is `AI-Joe-Desktop.desktop`.
