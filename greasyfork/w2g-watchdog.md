Long-running Watch2Gether rooms get heavy and sluggish over time. This keeps an eye on the room and reloads it for you at a safe moment, without losing your place in the chat.

- **Live stats badge** – memory (JS heap), main-thread lag and connection state, with a details panel. Turns yellow as memory climbs.
- **Safe auto-reload** – reloads when memory passes ~800 MB or lag stays high for a couple of minutes (no fixed time limit; optional via `maxUptimeHours`). It waits until you're idle and not typing, then shows a 15-second countdown you can cancel or snooze ("Not now").
- **Keeps your chat draft** – whatever you were typing is restored after the reload.
- **Disconnect recovery** – if the room is stuck on W2G's "not connected" spinner, it reloads after a short countdown, backing off on repeated failures. If W2G shows its "Error – you have been disconnected. Refresh the page to reconnect." info modal, it reloads within a few seconds instead of waiting for the spinner timeout.
- **"Room does not exist" recovery** – if W2G pops its "This Watch2gether room does not exist" info modal (often a transient hiccup), it reloads after a 5-second countdown, backing off and giving up after 5 tries in 10 minutes. Closing the modal cancels.
- **Tampermonkey menu** – show/hide the badge, move it to another corner, reload now, or snooze/resume auto-reload.

Only runs inside rooms (`w2g.tv/*/room/...`). Thresholds live in the `CFG` block at the top of the script.

| Before | After |
|--------|-------|
| ![Before](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/w2g-watchdog-before.png) | ![After](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/w2g-watchdog-after.png) |

---

Source, issues and more scripts: [RMoura98/moura-userscripts](https://github.com/RMoura98/moura-userscripts#w2g-watchdog). This description is synced from the README there.
