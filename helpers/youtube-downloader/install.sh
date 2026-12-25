#!/bin/bash
# Moved to ../yt-dlp-helper. This stays for older versions of YouTube Downloader, which show this address.
set -euo pipefail
curl -fsSL https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/yt-dlp-helper/install.sh | bash -s -- "$@"
