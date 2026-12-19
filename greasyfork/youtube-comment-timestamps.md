Puts a small white marker on the progress bar for every timestamp people mention in the comments (like `1:53:35 this part`). Hover a marker to see the comment above the thumbnail preview; click it to jump to that exact second.

- Reads the comments on its own as soon as a video opens, so there's no need to scroll down to the comments or reload, and it follows you from video to video.
- Scans **Top** comments, then **Newest** too when Top didn't already cover every comment, so timestamps late in long videos and streams aren't missed.
- Goes easy on YouTube: pages are read one at a time with a short random pause, videos opened in background tabs wait until you look at them, and results are cached for 6 hours so revisiting a video sends no requests.
- Busier moments stand out: a tick rises taller and brighter the more comments (and likes) point at that moment, like YouTube's "Most replayed" graph.
- Hover cards show each comment's like count, most-liked first. On comments with many timestamps, the card shows only the line with that timestamp; ticks that land on the same spot show their comments stacked.
- Works on **Shorts** too: ticks on the Short's progress line and pop-ups (each comment pops up once, not on every loop), using the same settings.
- Replaces the [YouTube Timestamps](https://github.com/ris58h/youtube-timestamps) extension; turn that off so you don't get two sets of markers.

Two extras while the video plays, both off by default:

- **Pop-ups while playing** — when the video reaches a comment's timestamp, the comment (with the timestamp taken out) pops up over the video for a few seconds, in the corner or edge you pick: top left, top, top right, right, bottom right, bottom, bottom left or left. Comments reaching the same moment share one card (the most-liked one, plus "+N more"), and **Pop-up minimum likes** keeps only well-liked comments (any, 10+, 100+, 1,000+ or 10,000+).
- **Peek ticks in full screen** — in full screen, with the controls hidden, the white tick peeks up from the bottom edge for a moment as the video passes a comment's timestamp.

### Settings

Open the player's gear menu and pick **Comment timestamps** (it also shows how many comments with timestamps it found). Besides the two extras above: how many pages of comments to read per sort (about 20 comments a page, 10 by default), whether to also scan Newest, whether to skip chapter-list comments, and **Rescan this video** to ignore the cache.

| Gear menu | Comment timestamps settings |
|-----------|-----------------------------|
| ![Gear menu](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/youtube-comment-timestamps-gear-menu.png) | ![Settings](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/youtube-comment-timestamps-settings.png) |

| Before | After |
|--------|-------|
| ![Before](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/youtube-comment-timestamps-before.png) | ![After](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/youtube-comment-timestamps-after.png) |

---

Source, issues and more scripts: [RMoura98/moura-userscripts](https://github.com/RMoura98/moura-userscripts#youtube-comment-timestamps). This description is synced from the README there.
