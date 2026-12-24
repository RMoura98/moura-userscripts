#!/bin/bash
# Installs (or updates) the local helper for the YouTube Downloader userscript on macOS.
#
#   Install or update:  curl -fsSL https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/youtube-downloader/install.sh | bash
#   Uninstall:          the same command, ending in: | bash -s -- --uninstall
set -euo pipefail

LABEL="com.moura.youtube-downloader"
DIR="$HOME/Library/Application Support/moura-youtube-downloader"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
SOURCE="https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/youtube-downloader/server.py"

main() {
  if [ "$(uname)" != "Darwin" ]; then
    echo "This installer is for macOS. On other systems, run server.py yourself with Python 3." >&2
    exit 1
  fi

  if [ "${1:-}" = "--uninstall" ]; then
    launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
    rm -f "$PLIST" "$DIR/server.py" "$DIR/server.py.new" "$DIR/config.json" "$DIR/helper.log"
    rmdir "$DIR" 2>/dev/null || true
    echo "Helper removed. yt-dlp, ffmpeg and deno were left installed."
    exit 0
  fi

  if ! command -v brew >/dev/null; then
    echo "Homebrew is needed first: https://brew.sh" >&2
    exit 1
  fi

  echo "Installing yt-dlp, ffmpeg and deno..."
  for tool in yt-dlp ffmpeg deno; do
    # </dev/null: this script itself arrives on stdin when piped to bash.
    if brew list --formula "$tool" >/dev/null 2>&1; then
      brew upgrade "$tool" </dev/null || true
    elif [ "$tool" = "yt-dlp" ] || ! command -v "$tool" >/dev/null; then
      brew install "$tool" </dev/null
    fi
  done

  # Homebrew's own Python, if there; otherwise whichever python3 works.
  local python
  python="$(brew --prefix)/bin/python3"
  [ -x "$python" ] || python="$(command -v python3)"

  mkdir -p "$DIR" "$HOME/Library/LaunchAgents"
  curl -fsSL "$SOURCE" -o "$DIR/server.py.new"
  mv "$DIR/server.py.new" "$DIR/server.py"
  local token
  token="$("$python" "$DIR/server.py" --token)"

  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$python</string><string>$DIR/server.py</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(brew --prefix)/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$DIR/helper.log</string>
  <key>StandardErrorPath</key><string>$DIR/helper.log</string>
</dict>
</plist>
EOF

  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
  # bootout returns before the old helper has fully stopped, so give bootstrap a few tries.
  local started=""
  for _ in 1 2 3 4 5; do
    if launchctl bootstrap "gui/$UID" "$PLIST" 2>/dev/null; then started=1; break; fi
    sleep 1
  done
  if [ -z "$started" ]; then
    echo "macOS didn't start the helper. Try running this installer again." >&2
    exit 1
  fi

  printf '%s' "$token" | pbcopy
  echo
  echo "Helper running. Its token is on your clipboard: paste it into the download dialog on YouTube."
  echo "Token: $token"
}

main "$@"
