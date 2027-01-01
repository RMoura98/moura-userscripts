#!/bin/bash
# Installs (or updates) yt-dlp Helper, for the YouTube, Instagram and TikTok Downloader and
# YouTube Stems userscripts, on macOS and Linux. For Windows, see install.ps1.
#
#   Install or update:  curl -fsSL https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/yt-dlp-helper/install.sh | bash
#   Uninstall:          the same command, ending in: | bash -s -- --uninstall
set -euo pipefail

SOURCE="https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/yt-dlp-helper/server.py"
LABEL="com.moura.yt-dlp-helper"            # macOS
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
NAME="yt-dlp Helper"                      # what Activity Monitor and Login Items show
SERVICE="yt-dlp-helper.service"            # Linux
UNIT="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$SERVICE"

# What it was called before December 2026, when it was only for YouTube.
OLD_LABEL="com.moura.youtube-downloader"
OLD_SERVICE="moura-youtube-downloader.service"

fail() { echo "$1" >&2; exit 1; }

# Downloads next to the target first, so an update never leaves a half-written file.
fetch() { curl -fsSL "$1" -o "$2.new" && mv "$2.new" "$2"; }

install_helper() {
  mkdir -p "$DIR"
  # The settings move along, so the token and folder stay the same.
  if [ -f "$OLD_DIR/config.json" ] && [ ! -f "$DIR/config.json" ]; then cp -p "$OLD_DIR/config.json" "$DIR/config.json"; fi
  fetch "$SOURCE" "$DIR/server.py"
  TOKEN="$("$PYTHON" "$DIR/server.py" --token)"
}

remove_old() {
  if [ "$(uname)" = "Darwin" ]; then
    launchctl bootout "gui/$UID/$OLD_LABEL" 2>/dev/null || true
    rm -f "$HOME/Library/LaunchAgents/$OLD_LABEL.plist"
  else
    systemctl --user disable --now "$OLD_SERVICE" 2>/dev/null || true
    rm -f "$(dirname "$UNIT")/$OLD_SERVICE"
  fi
  rm -rf "$OLD_DIR"
}

remove_files() {
  rm -rf "$DIR/bin" "$DIR/python" "$DIR/splitter" "$DIR/__pycache__"
  rm -f "$DIR/$NAME" "$DIR/pyvenv.cfg" "$DIR/server.py" "$DIR/config.json" "$DIR/helper.log"
  rmdir "$DIR" 2>/dev/null || true
}

# --- macOS -------------------------------------------------------------------

# macOS names a process after its program file, so every script shows up as "Python". Run the
# helper with a copy of Python that carries its own name, if that copy works here.
name_python() {
  local original
  original="$("$PYTHON" -c 'import os, sys
app = os.path.join(sys.base_prefix, "Resources/Python.app/Contents/MacOS/Python")
print(app if os.path.exists(app) else os.path.realpath(sys.executable))')" || return 0
  rm -f "$DIR/$NAME" "$DIR/pyvenv.cfg"  # where an earlier version kept them
  # Laid out like a virtual environment: pyvenv.cfg tells the copy where the rest of Python is.
  local copy="$DIR/python/bin/$NAME"
  rm -rf "$DIR/python"
  mkdir -p "$DIR/python/bin"
  "$PYTHON" -c 'import os, sys; print("home = " + os.path.join(sys.base_prefix, "bin"))' > "$DIR/python/pyvenv.cfg"
  if cp "$original" "$copy" && codesign --force --sign - "$copy" 2>/dev/null \
    && "$copy" -c 'import hmac, http.server, json, subprocess, tempfile' 2>/dev/null; then
    PYTHON="$copy"
  else
    rm -rf "$DIR/python"
  fi
}

install_macos() {
  command -v brew >/dev/null || fail "Homebrew is needed first: https://brew.sh"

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
  PYTHON="$(brew --prefix)/bin/python3"
  [ -x "$PYTHON" ] || PYTHON="$(command -v python3)"
  mkdir -p "$DIR"
  name_python
  install_helper

  mkdir -p "$(dirname "$PLIST")"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$PYTHON</string><string>$DIR/server.py</string></array>
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key><string>$(brew --prefix)/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$DIR/helper.log</string>
  <key>StandardErrorPath</key><string>$DIR/helper.log</string>
</dict>
</plist>
EOF

  remove_old
  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
  # bootout returns before the old helper has fully stopped, so give bootstrap a few tries.
  local started=""
  for _ in 1 2 3 4 5; do
    if launchctl bootstrap "gui/$UID" "$PLIST" 2>/dev/null; then started=1; break; fi
    sleep 1
  done
  [ -n "$started" ] || fail "macOS didn't start the helper. Try running this installer again."
}

uninstall_macos() {
  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  remove_files
  echo "Helper removed. yt-dlp, ffmpeg and deno were left installed."
}

# --- Linux -------------------------------------------------------------------

install_linux() {
  PYTHON="$(command -v python3)" || fail "Python 3 is needed first. Install python3 with your package manager."
  command -v ffmpeg >/dev/null || fail "ffmpeg is needed first. Install it with your package manager, for example: sudo apt install ffmpeg"

  local ytdlp deno
  case "$(uname -m)" in
    x86_64) ytdlp="yt-dlp_linux"; deno="deno-x86_64-unknown-linux-gnu.zip" ;;
    aarch64 | arm64) ytdlp="yt-dlp_linux_aarch64"; deno="deno-aarch64-unknown-linux-gnu.zip" ;;
    *) fail "Sorry, this installer only covers x86_64 and arm64." ;;
  esac

  # The official builds, kept in the helper's own folder: distro packages of yt-dlp are often
  # too old for YouTube.
  echo "Downloading yt-dlp and deno..."
  mkdir -p "$DIR/bin"
  fetch "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$ytdlp" "$DIR/bin/yt-dlp"
  fetch "https://github.com/denoland/deno/releases/latest/download/$deno" "$DIR/bin/deno.zip"
  rm -f "$DIR/bin/deno"
  "$PYTHON" -m zipfile -e "$DIR/bin/deno.zip" "$DIR/bin"
  rm "$DIR/bin/deno.zip"
  chmod +x "$DIR/bin/yt-dlp" "$DIR/bin/deno"
  install_helper

  if ! systemctl --user show-environment >/dev/null 2>&1; then
    remove_old
    BY_HAND=1
    echo "systemd isn't available for your user, so the helper can't start by itself."
    echo "Start it with: $PYTHON \"$DIR/server.py\""
    return
  fi
  mkdir -p "$(dirname "$UNIT")"
  cat > "$UNIT" <<EOF
[Unit]
Description=yt-dlp Helper

[Service]
ExecStart="$PYTHON" "$DIR/server.py"
Environment="PATH=$PATH"
Restart=on-failure

[Install]
WantedBy=default.target
EOF
  remove_old
  systemctl --user daemon-reload
  systemctl --user enable "$SERVICE" 2>/dev/null
  systemctl --user restart "$SERVICE"
}

uninstall_linux() {
  systemctl --user disable --now "$SERVICE" 2>/dev/null || true
  rm -f "$UNIT"
  systemctl --user daemon-reload 2>/dev/null || true
  remove_files
  echo "Helper removed, with its own copies of yt-dlp and deno."
}

# -----------------------------------------------------------------------------

# An older copy that kept running would hold the port, and the browser would go on asking for this update.
check_running() {
  local port running=""
  VERSION="$(sed -n 's/^VERSION = "\([^"]*\)".*/\1/p' "$DIR/server.py")"
  port="$(sed -n 's/.*"port": *\([0-9]*\).*/\1/p' "$DIR/config.json")"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    running="$(curl -s --noproxy 127.0.0.1 -m 3 -H 'X-Moura-Helper: 1' "http://127.0.0.1:$port/hello" | sed -n 's/.*"version": "\([^"]*\)".*/\1/p')" || true
    if [ -n "$running" ] || [ -n "${BY_HAND:-}" ]; then break; fi
    sleep 1
  done
  if [ "$running" = "$VERSION" ]; then return; fi
  if [ -n "$running" ]; then fail "An older helper ($running) is still running, so $VERSION couldn't start. Stop it or restart your computer, then run this command again."; fi
  if [ -z "${BY_HAND:-}" ]; then fail "The helper was installed, but it doesn't answer. Run this command again, or restart your computer first."; fi
}

copy_token() {
  if command -v pbcopy >/dev/null; then printf '%s' "$TOKEN" | pbcopy
  elif [ -n "${WAYLAND_DISPLAY:-}" ] && command -v wl-copy >/dev/null; then printf '%s' "$TOKEN" | wl-copy >/dev/null 2>&1
  elif [ -n "${DISPLAY:-}" ] && command -v xclip >/dev/null; then printf '%s' "$TOKEN" | xclip -selection clipboard >/dev/null 2>&1
  else return 1
  fi
}

main() {
  local system
  case "$(uname)" in
    Darwin) system="macos"; DIR="$HOME/Library/Application Support/yt-dlp-helper" ;;
    Linux) system="linux"; DIR="${XDG_DATA_HOME:-$HOME/.local/share}/yt-dlp-helper" ;;
    *) fail "This installer is for macOS and Linux. On Windows, use install.ps1." ;;
  esac

  OLD_DIR="$(dirname "$DIR")/moura-youtube-downloader"

  if [ "${1:-}" = "--uninstall" ]; then
    remove_old
    "uninstall_$system"
    return
  fi
  "install_$system"
  check_running

  echo
  echo "$NAME $VERSION is installed."
  echo "Go back to the download dialog in your browser and press Connect."
  echo
  echo "If there's no Connect button, paste this token there instead, and keep it private:"
  echo "$TOKEN"
  if copy_token; then echo "(It's on your clipboard too.)"; fi
}

main "$@"
