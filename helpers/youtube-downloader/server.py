#!/usr/bin/env python3
"""Local helper for the YouTube Downloader userscript.

Listens on 127.0.0.1 only and runs yt-dlp for the userscript. Every request needs the
secret token from config.json, so other websites and pages can't use it.

  python3 server.py            start the helper
  python3 server.py --token    print the token (creates the config if needed)

Works on macOS, Windows and Linux with only the standard library. Needs yt-dlp, ffmpeg and
a JavaScript runtime (Deno), either on the PATH or in a "bin" folder next to this file.
"""

import glob
import hmac
import json
import os
import re
import secrets
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

VERSION = "2026-12-24.3"  # keep HELPER_VERSION in the userscript the same
FEATURES = ["cut", "gif", "sponsors", "segments", "audio-language"]  # lets the userscript tell when this file needs updating
HERE = os.path.dirname(os.path.abspath(__file__))
WINDOWS = os.name == "nt"
CONFIG_PATH = os.environ.get("MOURA_YT_CONFIG", os.path.join(HERE, "config.json"))
MAX_RUNNING = 4
KEEP_FINISHED_SECONDS = 6 * 3600

VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
LANGUAGE = re.compile(r"[A-Za-z0-9-]{2,20}")
HEIGHTS = {144, 240, 360, 480, 720, 1080, 1440, 2160, 4320}
AUDIO_FORMATS = {"mp3", "m4a"}
# SponsorBlock's segment types, and how each is called in file names.
SEGMENTS = {
    "sponsor": "sponsor", "selfpromo": "selfpromo", "interaction": "reminder", "intro": "intro", "outro": "outro",
    "preview": "preview", "hook": "hook", "filler": "filler", "music_offtopic": "nonmusic",
}
GIF_WIDTHS = {320, 480, 640}
GIF_MAX_SECONDS = 30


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


def clock(seconds):
    """83.5 -> 1m23.5s, for file names."""
    minutes, rest = divmod(round(seconds, 1), 60)
    hours, minutes = divmod(int(minutes), 60)
    return (f"{hours}h" if hours else "") + (f"{minutes}m" if hours or minutes else "") + f"{round(rest, 1):g}s"


def own_command(*arguments):
    """This script as a command line for yt-dlp's --exec, which also expands % templates."""
    command = [sys.executable, os.path.abspath(__file__), *arguments]
    return (subprocess.list2cmdline(command) if WINDOWS else shlex.join(command)).replace("%", "%%")


def build_command(options, config, temp_dir):
    """Builds the yt-dlp command. `options` has already been validated."""
    height = options.get("height")
    audio = options.get("audio")
    gif = options.get("gif")
    language = options.get("audioLanguage")
    label = f"GIF {gif}px" if gif else audio or f"{height}p"
    if language:
        label += f", {language}"
    segments = options.get("skipSegments")
    if segments:
        # Every choice needs its own name: yt-dlp would otherwise cut the copy that's already there.
        label += ", no " + "+".join(SEGMENTS[name] for name in segments)
        if options.get("exactCuts"):
            label += " exact"
    start, end = options.get("start"), options.get("end")
    cut = start is not None or end is not None
    if cut:
        label += f", {clock(start or 0)}-{clock(end) if end is not None else 'end'}"
    command = [
        "yt-dlp", "--ignore-config", "--no-playlist", "--newline", "--progress", "--no-quiet", "--no-colors",
        "--encoding", "utf-8",
        "--no-mtime", "--embed-metadata",
        # A GIF is made from a small clip, which stays in the temporary folder.
        "-P", "home:" + (temp_dir if gif else os.path.expanduser(config["download_dir"])),
        "-P", "temp:" + temp_dir,
        "-o", f"%(title).150B ({label}) [%(id)s].%(ext)s",
        "--progress-template",
        "download:MOURA_PROGRESS %(progress.downloaded_bytes)s %(progress.total_bytes)s "
        "%(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s",
        "--print", "before_dl:MOURA_FORMATS %(requested_formats.:.format_id)j",
        "--print", "after_move:MOURA_FILE %(filepath)s",
    ]
    dub = f"[language={language}]" if language else ""
    if gif:
        command += ["-f", "bv*[vcodec^=avc1]/bv*/b", "-S", f"res:{360 if gif < 640 else 480}", "--merge-output-format", "mp4"]
    elif audio:
        wanted = "ba[ext=m4a]/ba/b" if audio == "m4a" else "ba/b"
        if language:
            wanted = f"ba[ext=m4a]{dub}/ba{dub}/" + wanted if audio == "m4a" else f"ba{dub}/" + wanted
        command += ["-f", wanted,
                    "-x", "--audio-format", audio, "--audio-quality", "0"]
    else:
        # Exact quality first, in the most widely playable codec; else the closest one below.
        exact = f"bv*[format_note^={height}p]"
        choices = (f"{exact}[vcodec^=avc1]+ba[ext=m4a]DUB/{exact}[vcodec^=av01]+ba[ext=m4a]DUB/"
                   f"{exact}+baDUB/bv*+baDUB")
        formats = choices.replace("DUB", "") + "/b"
        if language:
            formats = choices.replace("DUB", dub) + "/" + formats
        command += [
            "-f", formats,
            "-S", f"res:{height}", "--merge-output-format", "mp4",
        ]
        if options.get("subtitles"):
            language = options["subtitles"]
            # no-keep-subs removes the subtitle file once it is embedded in the video.
            command += ["--write-subs", "--write-auto-subs",
                        "--sub-langs", f"{language},{language}-orig"]
            if segments:
                # yt-dlp would cut embedded subtitles out of step, so they're set aside, timed for
                # the shorter video, and added at the end.
                command += ["--exec", "before_dl:" + own_command("--take-subtitles", os.path.join(temp_dir, "captions"))
                            + " --starts %(sponsorblock_chapters.:.start_time)#q --ends %(sponsorblock_chapters.:.end_time)#q"
                            + " --files %(requested_subtitles.:.filepath)#q"]
            else:
                command += ["--embed-subs", "--compat-options", "no-keep-subs"]
    if segments:
        command += ["--sponsorblock-remove", ",".join(segments)]
        if options.get("exactCuts"):
            # yt-dlp hides this ffmpeg's output, so its progress goes through a file.
            progress = os.path.join(temp_dir, "progress.txt").replace("\\", "/")
            command += ["--force-keyframes-at-cuts", "--postprocessor-args",
                        f"ModifyChapters+ffmpeg_o:-crf 18 -preset veryfast -progress {shlex.quote(progress)} -stats_period 0.5"]
    if cut:
        command += ["--download-sections", f"*{start or 0}-{'inf' if end is None else end}",
                    # Cuts run through ffmpeg, which reports how much of the clip is done.
                    "--downloader-args", "ffmpeg_i:-progress pipe:2 -nostats -stats_period 0.5"]
        if not audio:
            # Video can only be split cleanly at certain frames, so an exact cut re-encodes it.
            command += ["--force-keyframes-at-cuts", "--downloader-args", "ffmpeg_o:-crf 18 -preset veryfast"]
            if options.get("subtitles"):
                # yt-dlp doesn't cut subtitles, so this file does it, between their download and the video's.
                removed = [[0, start or 0]] + ([[end, 1e9]] if end else [])
                command += ["--exec", "before_dl:" + own_command("--cut-subtitles", json.dumps(removed))
                            + " %(requested_subtitles.:.filepath)#q"]
    command += [str(arg) for arg in config["yt_dlp_args"]]
    return command + ["--", "https://www.youtube.com/watch?v=" + options["videoId"]]


def cut_subtitles(path, removed, target=None):
    """Retimes a WebVTT or SRT file for a video that has these [start, end] parts removed."""
    stamp = r"(?:(\d+):)?(\d+):(\d+)[.,](\d{3})"
    timing = re.compile(stamp + r"[ \t]+-->[ \t]+" + stamp)
    ranges = []
    for start, end in sorted(removed):
        if ranges and start <= ranges[-1][1]:
            ranges[-1][1] = max(end, ranges[-1][1])
        else:
            ranges.append([start, end])

    def seconds(parts):
        hours, minutes, secs, millis = (int(part or 0) for part in parts)
        return hours * 3600 + minutes * 60 + secs + millis / 1000

    def moved(time):
        return time - sum(min(time, end) - start for start, end in ranges if start < time)

    def text(value):
        millis = round(value * 1000)
        mark = "," if path.lower().endswith(".srt") else "."
        return f"{millis // 3600000:02}:{millis // 60000 % 60:02}:{millis // 1000 % 60:02}{mark}{millis % 1000:03}"

    with open(path, encoding="utf-8") as file:
        blocks = re.split(r"\n[ \t]*\n", file.read())
    kept = []
    for block in blocks:
        match = timing.search(block)
        if match:
            begin, finish = moved(seconds(match.groups()[:4])), moved(seconds(match.groups()[4:]))
            if finish - begin < 0.05:  # all of it was removed
                continue
            block = block[:match.start()] + f"{text(begin)} --> {text(finish)}" + block[match.end():]
        kept.append(block)
    with open(target or path, "w", encoding="utf-8") as file:
        file.write("\n\n".join(kept).rstrip("\n") + "\n")


def subtitle_command(arguments):
    """Runs from yt-dlp's --exec. Missing values arrive as "NA"."""
    if arguments[0] == "--cut-subtitles":
        for path in arguments[2:]:
            if os.path.isfile(path):
                cut_subtitles(path, json.loads(arguments[1]))
        return
    target = arguments[1]
    lists = {}
    for argument in arguments[2:]:
        if argument in ("--starts", "--ends", "--files"):
            current = lists.setdefault(argument, [])
        elif argument != "NA":
            current.append(argument)
    removed = [[float(start), float(end)] for start, end in zip(lists["--starts"], lists["--ends"])]
    files = [path for path in lists["--files"] if os.path.isfile(path)]
    if files:
        cut_subtitles(files[0], removed, target + os.path.splitext(files[0])[1])
    for path in files:
        os.remove(path)


def validate(body):
    if not isinstance(body, dict):
        raise ValueError("Expected a JSON object.")
    video_id = body.get("videoId")
    if not isinstance(video_id, str) or not VIDEO_ID.fullmatch(video_id):
        raise ValueError("That isn't a valid video ID.")
    options = {"videoId": video_id}
    for key in ("start", "end", "duration"):
        value = body.get(key)
        if value is None:
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 <= value <= 7 * 86400:
            raise ValueError("That isn't a valid time.")
        options[key] = round(value, 2)
    if "end" in options and options["end"] <= options.get("start", 0):
        raise ValueError("The cut has to end after it starts.")
    if body.get("gif") is not None:
        if body["gif"] not in GIF_WIDTHS:
            raise ValueError("Unknown GIF size.")
        if "end" not in options or options["end"] - options.get("start", 0) > GIF_MAX_SECONDS:
            raise ValueError(f"A GIF can be up to {GIF_MAX_SECONDS} seconds long.")
        options["gif"] = body["gif"]
        return options
    if body.get("audioLanguage"):
        if not isinstance(body["audioLanguage"], str) or not LANGUAGE.fullmatch(body["audioLanguage"]):
            raise ValueError("Unknown audio language.")
        options["audioLanguage"] = body["audioLanguage"]
    skip = body.get("skipSegments") or (["sponsor"] if body.get("skipSponsors") else None)
    if skip:
        if not isinstance(skip, list) or not all(isinstance(name, str) and name in SEGMENTS for name in skip):
            raise ValueError("Unknown segment type.")
        if "start" in options or "end" in options:
            raise ValueError("Segments can only be skipped in a full video.")
        options["skipSegments"] = [name for name in SEGMENTS if name in skip]
        # Audio can be cut anywhere, so only video ever needs re-encoding.
        if body.get("exactCuts") is True and body.get("audio") is None:
            options["exactCuts"] = True
    if body.get("audio") is not None:
        if body["audio"] not in AUDIO_FORMATS:
            raise ValueError("Unknown audio format.")
        options["audio"] = body["audio"]
        return options
    if body.get("height") not in HEIGHTS:
        raise ValueError("Unknown quality.")
    options["height"] = body["height"]
    if body.get("subtitles") and "skipSegments" in options:
        options["exactCuts"] = True  # or the subtitles would drift out of step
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
        self.state = "starting"  # starting, downloading, cutting, converting, processing, done, error, cancelled
        self.percent = 0
        self.step = None  # what yt-dlp is doing before the download starts
        end = options.get("end", options.get("duration"))
        self.clip_seconds = end - options.get("start", 0) if end and ("start" in options or "end" in options) else None
        self.clip_done = 0
        self.half = bool(options.get("exactCuts"))  # downloading is only half of the work
        self.converting = False  # the second half of making a GIF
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
        try:
            if self.half:
                threading.Thread(target=self.watch_exact_cuts, args=(os.path.join(temp_dir, "progress.txt"),), daemon=True).start()
            code = self.run_program(build_command(self.options, self.config, temp_dir))
            if code == 0 and self.file and self.options.get("gif"):
                clip, self.file = self.file, None
                name = os.path.splitext(os.path.basename(clip))[0] + ".gif"
                target = os.path.join(os.path.expanduser(self.config["download_dir"]), name)
                self.converting = True
                code = self.run_program(self.gif_command(clip, os.path.join(temp_dir, "out.gif")))
                if code == 0:
                    shutil.move(os.path.join(temp_dir, "out.gif"), target)
                    self.file = target
                elif code is not None:
                    self.error = "ffmpeg couldn't make the GIF."
            captions = glob.glob(os.path.join(temp_dir, "captions.*"))
            if code == 0 and self.file and captions:
                merged = os.path.join(temp_dir, "merged.mp4")
                code = self.run_program([
                    "ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", self.file, "-i", captions[0],
                    "-map", "0", "-map", "-0:d", "-map", "1", "-c", "copy", "-c:s", "mov_text", "-map_metadata", "0", merged])
                if code == 0:
                    shutil.move(merged, self.file)
                elif code is not None:
                    self.error = "ffmpeg couldn't add the subtitles."
            if code is None:  # cancelled before it started
                return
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

    def run_program(self, command):
        # Its own process group, so cancelling stops ffmpeg too. No console window on Windows.
        new_group = {"creationflags": subprocess.CREATE_NO_WINDOW} if WINDOWS else {"start_new_session": True}
        with self.lock:
            if self.state == "cancelled":
                return None
            self.process = subprocess.Popen(
                command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace", **new_group,
            )
        for line in self.process.stdout:
            self.read_line(line.strip())
        return self.process.wait()

    def watch_exact_cuts(self, path):
        """Follows ffmpeg's progress file while it re-encodes the video, the second half of the bar."""
        duration = self.options.get("duration")
        while self.running and duration:
            time.sleep(0.5)
            try:
                with open(path, encoding="utf-8") as file:
                    times = re.findall(r"out_time_us=(\d+)", file.read())
            except OSError:
                continue  # not there yet
            if times and self.state in ("downloading", "processing", "cutting"):
                self.state, self.speed, self.eta = "cutting", None, None
                share = min(int(times[-1]) / 1e6 / duration, 1)
                self.percent = max(self.percent, round(50 + share * 50, 1))

    def gif_command(self, clip, target):
        # A palette made for this clip keeps the colours close to the video's.
        filters = (f"fps=12,scale={self.options['gif']}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];"
                   "[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle")
        return ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-progress", "pipe:2", "-nostats", "-stats_period", "0.5",
                "-i", clip, "-filter_complex", filters, "-loop", "0", target]

    def read_line(self, line):
        if line.startswith("MOURA_PROGRESS "):
            done, total, estimate, speed, eta = (number(part) for part in line.split()[1:6])
            total = total or estimate
            if done is None or self.clip_seconds:  # ffmpeg reports a clip's progress instead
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
                self.percent = max(self.percent, round(percent / 2 if self.half else percent, 1))
        elif line.startswith("out_time_us=") and self.clip_seconds:
            done = number(line.split("=", 1)[1])
            if done is not None and self.state != "cancelled":
                self.clip_done = max(0, done / 1e6)
                self.state = "converting" if self.converting else "cutting"
                percent = min(self.clip_done / self.clip_seconds, 1) * 100
                if self.options.get("gif"):
                    percent = percent / 2 + (50 if self.converting else 0)
                self.percent = max(self.percent, round(percent, 1))
        elif line.startswith("speed=") and self.clip_seconds:
            pace = number(line.split("=", 1)[1].strip().rstrip("x"))
            self.eta = (self.clip_seconds - self.clip_done) / pace if pace and self.clip_done < self.clip_seconds else None
        elif self.state == "starting" and line.startswith("["):
            if "Extracting URL" in line or "Downloading webpage" in line:
                self.step = "Reading the video page"
            elif "player" in line or "client" in line:
                self.step = "Getting the video's formats"
            elif line.startswith("[jsc") or "challenge" in line:
                self.step = "Unlocking the formats"
            elif line.startswith("[SponsorBlock]"):
                self.step = "Looking up segments to skip"
            elif line.startswith(("[info]", "[download]", "[hlsnative]")):
                self.step = "Connecting to YouTube's servers"
        elif line.startswith("MOURA_FORMATS "):
            try:
                self.streams = max(1, len(json.loads(line.split(" ", 1)[1]) or []))
            except (ValueError, TypeError):
                self.streams = 1
        elif line.startswith("MOURA_FILE "):
            self.file = line.split(" ", 1)[1]
        elif line.startswith("ERROR:"):
            self.error = re.sub(r"^ERROR:\s*(\[\w+\]\s*)?([\w-]{11}:\s*)?", "", line)[:400]
        elif line.startswith(("[Merger]", "[ExtractAudio]", "[EmbedSubtitle]", "[Metadata]", "[ModifyChapters]")):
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
            "id": self.id, "state": self.state, "percent": self.percent, "step": self.step, "speed": self.speed,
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
            self.reply(200, {"version": VERSION, "features": FEATURES, "missing": missing})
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
    if len(sys.argv) > 1 and sys.argv[1] in ("--cut-subtitles", "--take-subtitles"):
        subtitle_command(sys.argv[1:])
        return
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
