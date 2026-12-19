Connects Trakt show and movie pages (`app.trakt.tv`) and MyAnimeList anime pages (`myanimelist.net/anime/…`) to your own media stack. One script and one set of settings for both sites. No Trakt or MAL API key needed.

**On Trakt**

- **Action button** in Trakt's action bar, with a status dot (following / paused / error) and a dropdown styled like Trakt's own menus.
- **Sonarr / Radarr**: see episode or file status and size, follow or unfollow, monitor the current season, start a search, or add the title (with your chosen quality profile and root folder).
- **Jellyfin**: if the title (or season) is in your library, a Jellyfin tile shows up in "Where to Watch" and opens it directly.
- **Home auto-refresh**: reloads `app.trakt.tv/home` once it has been open for an hour (not while you're typing or the dropdown is open), so Up Next stays current. Change `HOME_REFRESH_MINUTES` to adjust.

**On MyAnimeList**

- A **Library** section in the sidebar, in MAL's own style: follow status, episode counts for the exact season the MAL entry covers, follow/unfollow, monitor that season, start a search, or add the series to Sonarr as an anime series (movies go to Radarr).
- MAL's **Watch Episodes** button turns into **Watch on Jellyfin** and opens the right season or movie when you have it.
- IDs come from [Fribb/anime-lists](https://github.com/Fribb/anime-lists) (cached for 7 days), then the ARM API, then a title search in Sonarr/Radarr.

Jellyfin is matched by TVDB/TMDB id first, then by exact name and year, so libraries that use other metadata (e.g. AniDB for anime) are still found.

Nothing personal is stored in the script: set the Sonarr, Radarr and Jellyfin URLs and API keys from the Tampermonkey menu (or **Settings** on either site). **↻ Refresh caches** in the menu clears the cached ID matches and Jellyfin index. Failed requests are logged to the console under `[arr-jellyfin]`, with keys masked.

**Trakt**

| Before | After |
|--------|-------|
| ![Before](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/trakt-arr-jellyfin-before.png) | ![After](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/trakt-arr-jellyfin-after.png) |

**MyAnimeList**

| Before | After |
|--------|-------|
| ![Before](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/trakt-arr-jellyfin-mal-before.png) | ![After](https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/previews/trakt-arr-jellyfin-mal-after.png) |

---

Source, issues and more scripts: [RMoura98/moura-userscripts](https://github.com/RMoura98/moura-userscripts#trakt--mal--sonarr--radarr--jellyfin). This description is synced from the README there.
