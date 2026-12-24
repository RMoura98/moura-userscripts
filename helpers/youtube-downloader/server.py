#!/usr/bin/env python3
"""Local helper for the YouTube Downloader userscript.

Listens on 127.0.0.1 only and runs yt-dlp for the userscript. Every request needs the
secret token from config.json, so other websites and pages can't use it.

  python3 server.py            start the helper
  python3 server.py --token    print the token (creates the config if needed)

Works on macOS, Windows and Linux with only the standard library. Needs yt-dlp, ffmpeg and
a JavaScript runtime (Deno), either on the PATH or in a "bin" folder next to this file.
"""

import hmac
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = "2026-12-24"
HERE = os.path.dirname(os.path.abspath(__file__))
WINDOWS = os.name == "nt"
CONFIG_PATH = os.environ.get("MOURA_YT_CONFIG", os.path.join(HERE, "config.json"))
MAX_RUNNING = 4
KEEP_FINISHED_SECONDS = 6 * 3600

VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
LANGUAGE = re.compile(r"[A-Za-z0-9-]{2,20}")
HEIGHTS = {144, 240, 360, 480, 720, 1080, 1440, 2160, 4320}
AUDIO_FORMATS = {"mp3", "m4a"}


# --- Config ------------------------------------------------------------------


def default_download_dir():
    """Linux can have a translated Downloads folder, such as ~/Transferências."""
    if sys.platform.startswith("linux") and shutil.which("xdg-user-dir"):
        found = subprocess.run(["xdg-user-dir", "DOWNLOAD"], stdout=subprocess.PIPE, text=True).stdout.strip()
        if found and os.path.realpath(found) != os.path.realpath(os.path.expanduser("~")):
            return found
    return "~/Downloads"


def load_config():
    config = {}
    if os.path.exists(CONFIG_PATH):
        with open(CONFIG_PATH, encoding="utf-8") as file:
            config = json.load(file)
    defaults = {
        "token": secrets.token_urlsafe(24),
        "port": 47823,
        "download_dir": default_download_dir(),
        "yt_dlp_args": [],  # extra yt-dlp options, one list item per argument
    }
    missing = {key: value for key, value in defaults.items() if key not in config}
    if missing:
        config.update(missing)
        # Owner-only from the start, since it holds the token.
        fd = os.open(CONFIG_PATH, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            json.dump(config, file, indent=2)
        os.chmod(CONFIG_PATH, 0o600)
    return config


# --- yt-dlp ------------------------------------------------------------------


def build_command(options, config, temp_dir):
    """Builds the yt-dlp command. `options` has already been validated."""
    height = options.get("height")
    audio = options.get("audio")
    label = audio or f"{height}p"
    command = [
        "yt-dlp", "--ignore-config", "--no-playlist", "--newline", "--progress", "--no-colors",
        "--encoding", "utf-8",
        "--no-mtime", "--embed-metadata",
        "-P", "home:" + os.path.expanduser(config["download_dir"]),
        "-P", "temp:" + temp_dir,
        "-o", f"%(title).150B ({label}) [%(id)s].%(ext)s",
        "--progress-template",
        "download:MOURA_PROGRESS %(progress.downloaded_bytes)s %(progress.total_bytes)s "
        "%(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s",
        "--print", "before_dl:MOURA_FORMATS %(requested_formats.:.format_id)j",
        "--print", "after_move:MOURA_FILE %(filepath)s",
    ]
    if audio:
        command += ["-f", "ba[ext=m4a]/ba/b" if audio == "m4a" else "ba/b",
                    "-x", "--audio-format", audio, "--audio-quality", "0"]
    else:
        # Exact quality first, in the most widely playable codec; else the closest one below.
        exact = f"bv*[format_note^={height}p]"
        command += [
            "-f", f"{exact}[vcodec^=avc1]+ba[ext=m4a]/{exact}[vcodec^=av01]+ba[ext=m4a]/"
                  f"{exact}+ba/bv*+ba/b",
            "-S", f"res:{height}", "--merge-output-format", "mp4",
        ]
        if options.get("subtitles"):
            language = options["subtitles"]
            # Without --write-subs, the subtitle file is removed once it is embedded.
            command += ["--write-auto-subs", "--embed-subs",
                        "--sub-langs", f"{language},{language}-orig"]
    command += [str(arg) for arg in config["yt_dlp_args"]]
    return command + ["--", "https://www.youtube.com/watch?v=" + options["videoId"]]


def validate(body):
    if not isinstance(body, dict):
        raise ValueError("Expected a JSON object.")
    video_id = body.get("videoId")
    if not isinstance(video_id, str) or not VIDEO_ID.fullmatch(video_id):
        raise ValueError("That isn't a valid video ID.")
    options = {"videoId": video_id}
    if body.get("audio") is not None:
        if body["audio"] not in AUDIO_FORMATS:
            raise ValueError("Unknown audio format.")
        options["audio"] = body["audio"]
        return options
    if body.get("height") not in HEIGHTS:
        raise ValueError("Unknown quality.")
    options["height"] = body["height"]
    if body.get("subtitles"):
        if not isinstance(body["subtitles"], str) or not LANGUAGE.fullmatch(body["subtitles"]):
            raise ValueError("Unknown subtitle language.")
        options["subtitles"] = body["subtitles"]
    return options


def number(text):
    try:
        return float(text)
    except ValueError:
        return None


class Job:
    def __init__(self, options, config):
        self.id = secrets.token_hex(8)
        self.options = options
        self.config = config
        self.state = "starting"  # starting, downloading, processing, done, error, cancelled
        self.percent = 0
        self.speed = None
        self.eta = None
        self.file = None
        self.error = None
        self.finished_at = None
        self.process = None
        self.streams = 1
        self.stream = 0
        self.last_bytes = 0
        self.lock = threading.Lock()

    def start(self):
        threading.Thread(target=self.run, daemon=True).start()

    @property
    def running(self):
        return self.finished_at is None

    def run(self):
        temp_dir = tempfile.mkdtemp(prefix="moura-yt-")
        # Its own process group, so cancelling stops ffmpeg too. No console window on Windows.
        new_group = {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {"start_new_session": True}
        try:
            with self.lock:
                if self.state == "cancelled":
                    return
                self.process = subprocess.Popen(
                    build_command(self.options, self.config, temp_dir),
                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                    text=True, encoding="utf-8", errors="replace", **new_group,
                )
            for line in self.process.stdout:
                self.read_line(line.strip())
            code = self.process.wait()
            with self.lock:
                if self.state == "cancelled":
                    return
                if code == 0 and self.file:
                    self.state, self.percent = "done", 100
                else:
                    self.state = "error"
                    self.error = self.error or f"yt-dlp stopped with code {code}."
        except FileNotFoundError:
            self.state, self.error = "error", "yt-dlp isn't installed, or isn't on the helper's PATH."
        except Exception as error:  # the job must always end in a state the page can show
            self.state, self.error = "error", str(error)
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)
            self.finished_at = time.time()

    def read_line(self, line):
        if line.startswith("MOURA_PROGRESS "):
            done, total, estimate, speed, eta = (number(part) for part in line.split()[1:6])
            total = total or estimate
            if done is None:
                return
            if done < self.last_bytes and self.stream < self.streams - 1:
                self.stream += 1  # video finished, audio started
            self.last_bytes = done
            self.speed, self.eta = speed, eta
            if self.state != "cancelled":
                self.state = "downloading"
            if total:
                # The video is nearly all of the size, so it gets most of the bar.
                part = min(done / total, 1)
                if self.streams == 1:
                    percent = part * 100
                else:
                    percent = part * 92 if self.stream == 0 else 92 + part * 8
                self.percent = max(self.percent, round(percent, 1))
        elif line.startswith("MOURA_FORMATS "):
            try:
                self.streams = max(1, len(json.loads(line.split(" ", 1)[1]) or []))
            except (ValueError, TypeError):
                self.streams = 1
        elif line.startswith("MOURA_FILE "):
            self.file = line.split(" ", 1)[1]
        elif line.startswith("ERROR:"):
            self.error = re.sub(r"^ERROR:\s*(\[\w+\]\s*)?([\w-]{11}:\s*)?", "", line)[:400]
        elif line.startswith(("[Merger]", "[ExtractAudio]", "[EmbedSubtitle]", "[Metadata]")):
            if self.state != "cancelled":
                self.state = "processing"

    def cancel(self):
        with self.lock:
            if not self.running:
                return
            self.state = "cancelled"
            if self.process and self.process.poll() is None:
                if WINDOWS:
                    subprocess.run(["taskkill", "/T", "/F", "/PID", str(self.process.pid)],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                   creationflags=subprocess.CREATE_NO_WINDOW)
                else:
                    try:
                        os.killpg(self.process.pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass

    def reveal(self):
        if self.state != "done" or not os.path.exists(self.file):
            return False
        if sys.platform == "darwin":
            subprocess.Popen(["open", "-R", self.file])
        elif WINDOWS:
            # One string: Explorer wants the quotes around the path only. Paths can't contain quotes.
            subprocess.Popen(f'explorer /select,"{os.path.normpath(self.file)}"')
        else:
            subprocess.Popen(["xdg-open", os.path.dirname(self.file)])
        return True

    def as_dict(self):
        return {
            "id": self.id, "state": self.state, "percent": self.percent, "speed": self.speed,
            "eta": self.eta, "error": self.error,
            "file": os.path.basename(self.file) if self.file else None,
            "folder": os.path.basename(os.path.dirname(self.file)) if self.file else None,
        }


# --- HTTP --------------------------------------------------------------------


class Helper(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = not WINDOWS  # there it would let two helpers share the port

    def __init__(self, config):
        self.config = config
        self.jobs = {}
        self.jobs_lock = threading.Lock()
        super().__init__(("127.0.0.1", config["port"]), Handler)

    def add_job(self, options):
        with self.jobs_lock:
            now = time.time()
            self.jobs = {key: job for key, job in self.jobs.items()
                         if job.running or now - job.finished_at < KEEP_FINISHED_SECONDS}
            if sum(job.running for job in self.jobs.values()) >= MAX_RUNNING:
                return None
            job = Job(options, self.config)
            self.jobs[job.id] = job
        job.start()
        return job


class Handler(BaseHTTPRequestHandler):
    server_version = "MouraYouTubeHelper"
    timeout = 15

    def log_message(self, *args):
        pass

    def reply(self, status, data):
        payload = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    def allowed(self):
        port = self.server.server_address[1]
        # The Host check stops DNS rebinding; there are no CORS headers on purpose.
        if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            self.reply(403, {"error": "Forbidden."})
            return False
        expected = "Bearer " + self.server.config["token"]
        given = self.headers.get("Authorization", "")
        if not hmac.compare_digest(given.encode(), expected.encode()):
            self.reply(401, {"error": "Wrong token."})
            return False
        return True

    def find_job(self, action=""):
        match = re.fullmatch(r"/jobs/([0-9a-f]{16})" + action, self.path)
        job = self.server.jobs.get(match.group(1)) if match else None
        if not job:
            self.reply(404, {"error": "Not found."})
        return job

    def do_GET(self):
        if not self.allowed():
            return
        if self.path == "/status":
            missing = [tool for tool in ("yt-dlp", "ffmpeg") if not shutil.which(tool)]
            if not any(shutil.which(tool) for tool in ("deno", "node", "bun", "qjs")):
                missing.append("deno")
            self.reply(200, {"version": VERSION, "missing": missing})
            return
        job = self.find_job()
        if job:
            self.reply(200, job.as_dict())

    def do_POST(self):
        if not self.allowed():
            return
        if self.path != "/jobs":
            job = self.find_job("/reveal")
            if job:
                shown = job.reveal()
                self.reply(200 if shown else 410, {} if shown else {"error": "The file was moved or deleted."})
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 4096:
                raise ValueError("Bad request size.")
            options = validate(json.loads(self.rfile.read(length)))
        except ValueError as error:
            self.reply(400, {"error": str(error)})
            return
        job = self.server.add_job(options)
        if job:
            self.reply(201, job.as_dict())
        else:
            self.reply(429, {"error": f"{MAX_RUNNING} downloads are already running. Wait for one to finish."})

    def do_DELETE(self):
        if not self.allowed():
            return
        job = self.find_job()
        if job:
            job.cancel()
            self.reply(200, job.as_dict())


def main():
    os.environ["PATH"] = os.path.join(HERE, "bin") + os.pathsep + os.environ.get("PATH", "")
    config = load_config()
    if "--token" in sys.argv:
        print(config["token"])
        return
    helper = Helper(config)
    print(f"YouTube Downloader helper {VERSION} on http://127.0.0.1:{config['port']}", flush=True)

    def stop(*_):
        for job in list(helper.jobs.values()):
            job.cancel()
        threading.Thread(target=helper.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    helper.serve_forever()


if __name__ == "__main__":
    main()
