#!/usr/bin/env python3
"""yt-dlp Helper, for the YouTube, Instagram and TikTok Downloader and YouTube Stems userscripts.

Listens on 127.0.0.1 only. Runs yt-dlp for YouTube, and ffmpeg for Instagram's files
and for files the userscript hands over. Every request needs the
secret token from config.json, so other websites and pages can't use it. A userscript gets the
token by asking to connect, which you approve in a pop-up on this computer.

  python3 server.py            start the helper
  python3 server.py --token    print the token (creates the config if needed)

Works on macOS, Windows and Linux with only the standard library. Needs yt-dlp, ffmpeg and
a JavaScript runtime (Deno), either on the PATH or in a "bin" folder next to this file.

Splitting songs into stems needs Demucs, which is large. The helper installs it in a "splitter"
folder next to this file the first time someone splits a song, and never otherwise.
"""

import ctypes
import glob
import hashlib
import hmac
import json
import os
import platform
import re
import secrets
import select
import shlex
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, urlsplit

VERSION = "2027-01-02.2"  # raise HELPER_VERSION in a userscript when it needs this version
FEATURES = ["cut", "gif", "sponsors", "segments", "cut-segments", "audio-language", "subtitle-file", "instagram", "files", "connect", "browser", "stems", "all-stems", "stem-sizes", "stem-quality"]  # lets the userscript tell when this file needs updating
HERE = os.path.dirname(os.path.abspath(__file__))
WINDOWS = os.name == "nt"
CONFIG_PATH = os.environ.get("MOURA_YT_CONFIG", os.path.join(HERE, "config.json"))
MAX_RUNNING = 4
KEEP_FINISHED_SECONDS = 6 * 3600
NAME = "yt-dlp Helper"
APPS = {"YouTube Downloader", "Instagram Downloader", "TikTok Downloader", "YouTube Stems"}  # who may ask to connect
ASK_SECONDS = 90  # how long the pop-up waits
MAX_FILE_BYTES = 1024 ** 3
KEEP_FILE_SECONDS = 3600  # for files handed over and never used
PICK_UP_SECONDS = 15  # how long a finished file waits for the browser before it goes to the download folder

VIDEO_ID = re.compile(r"[A-Za-z0-9_-]{11}")
LANGUAGE = re.compile(r"[A-Za-z0-9-]{2,20}")
HEIGHTS = {144, 240, 360, 480, 720, 1080, 1440, 2160, 4320}
AUDIO_FORMATS = {"mp3", "m4a"}
# SponsorBlock's segment types, and how each is called in file names.
SEGMENTS = {
    "sponsor": "sponsor", "selfpromo": "selfpromo", "interaction": "reminder", "intro": "intro", "outro": "outro",
    "preview": "preview", "hook": "hook", "filler": "filler", "music_offtopic": "nonmusic",
}
# YouTube's SRT has clean lines, while its WebVTT repeats them for automatic captions.
SUBTITLE_FORMATS = "srt/vtt/best"
GIF_WIDTHS = {320, 480, 640}
GIF_MAX_SECONDS = 30
# Instagram files: the userscript sends their addresses, so only Instagram's own file servers are allowed.
MEDIA_HOST = re.compile(r"(?:[a-z0-9-]+\.)+(?:fbcdn\.net|cdninstagram\.com)")
FILE_ID = re.compile(r"[0-9a-f]{16}")
MEDIA_NAME = re.compile(r"[A-Za-z0-9_][A-Za-z0-9._-]{0,99}")
# Stems, in the order they're kept and shown, and which of Demucs' parts each one is.
STEMS = {"music": "other", "vocals": "vocals", "bass": "bass", "drums": "drums"}
STEMS_KBPS = (96, 160)  # for each stem; the first is the default
STEMS_MAX_SECONDS = 1200  # longer ones need too much memory
SPLITTER_DIR = os.path.join(HERE, "splitter")
SPLITTER_PACKAGES = ["demucs==4.1.0", "numpy", "certifi"]
SPLITTER_MODEL = "htdemucs"
# uv installs the splitter with a Python of its own, since PyTorch doesn't support every version.
UV_URL = "https://github.com/astral-sh/uv/releases/download/0.11.32/"
UV_BUILDS = {  # file, and its SHA-256
    ("darwin", "x86_64"): ("uv-x86_64-apple-darwin.tar.gz", "77f5ca26c0de20e992a3677a174fe1121ee25c36f9b1434a863f75bf077a05eb"),
    ("darwin", "arm64"): ("uv-aarch64-apple-darwin.tar.gz", "ed336d0ba49db8ef89b2b41fffa372ce63bd032f22a56f001c265891aec32829"),
    ("linux", "x86_64"): ("uv-x86_64-unknown-linux-gnu.tar.gz", "aab924fd522efd06f1c5f3b93a243864fc453132c94b2dc49f1371b528a4b967"),
    ("linux", "arm64"): ("uv-aarch64-unknown-linux-gnu.tar.gz", "4d4fa08d95b06642e5800df6a22bd71455f23f988269e18da2847971d8c0bf31"),
    ("win32", "x86_64"): ("uv-x86_64-pc-windows-msvc.zip", "acfde570451cfdb8689fa159a138ee805ba4e241c466432750302c86254b0984"),
}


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


def removed_from_clip(options):
    """The segments to skip as merged [start, end] parts of the clip, which starts at 0."""
    start, end = options.get("start", 0), options.get("end", 1e9)
    parts = []
    for first, last in sorted(options.get("removed", [])):
        first, last = max(first, start) - start, min(last, end) - start
        if last - first < 0.05:
            continue
        if parts and first <= parts[-1][1]:
            parts[-1][1] = max(last, parts[-1][1])
        else:
            parts.append([first, last])
    return parts


def drop_filters(parts):
    """ffmpeg options that leave these parts out while the clip is being encoded."""
    if not parts:
        return ""
    keep = "not(" + "+".join(f"between(t,{first:.3f},{last:.3f})" for first, last in parts) + ")"
    shift = "PTS-(" + "+".join(f"gte(T,{last:.3f})*{last - first:.3f}" for first, last in parts) + ")/TB"
    video = f"select='{keep}',setpts='{shift}'"
    audio = f"aselect='{keep}',asetpts='{shift}',aresample=async=1"
    return f" -vf {shlex.quote(video)} -af {shlex.quote(audio)}"


def build_command(options, config, temp_dir):
    """Builds the yt-dlp command. `options` has already been validated."""
    height = options.get("height")
    audio = options.get("audio")
    start, end = options.get("start"), options.get("end")
    cut = start is not None or end is not None
    exact_cuts = options.get("exactCuts")
    gif = options.get("gif")
    language = options.get("audioLanguage")
    label = f"GIF {gif}px" if gif else audio or f"{height}p"
    if language:
        label += f", {language}"
    segments = options.get("skipSegments")
    if segments:
        # Every choice needs its own name: yt-dlp would otherwise cut the copy that's already there.
        label += ", no " + "+".join(SEGMENTS[name] for name in segments)
        if exact_cuts and not cut:
            label += " exact"
    if cut:
        label += f", {clock(start or 0)}-{clock(end) if end is not None else 'end'}"
        if not audio and not gif and not exact_cuts:
            label += " quick"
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
        "--print", "before_dl:MOURA_NAME %(filename)s",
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
                        "--sub-format", SUBTITLE_FORMATS, "--sub-langs", f"{language},{language}-orig"]
            if segments and cut:
                removed = [[0, start or 0]] + ([[end, 1e9]] if end else []) + options["removed"]
                command += ["--exec", "before_dl:" + own_command("--take-subtitles", os.path.join(temp_dir, "captions"),
                                                                 "--removed", json.dumps(removed))
                            + " --files %(requested_subtitles.:.filepath)#q"]
            elif segments:
                # yt-dlp would cut embedded subtitles out of step, so they're set aside, timed for
                # the shorter video, and added at the end.
                command += ["--exec", "before_dl:" + own_command("--take-subtitles", os.path.join(temp_dir, "captions"))
                            + " --starts %(sponsorblock_chapters.:.start_time)#q --ends %(sponsorblock_chapters.:.end_time)#q"
                            + " --files %(requested_subtitles.:.filepath)#q"]
            else:
                command += ["--embed-subs", "--compat-options", "no-keep-subs"]
    if segments and not cut:
        command += ["--sponsorblock-remove", ",".join(segments)]
    if cut:
        command += ["--download-sections", f"*{start or 0}-{'inf' if end is None else end}",
                    "--no-embed-chapters",  # they'd have the full video's times
                    # Cuts run through ffmpeg, which reports how much of the clip is done.
                    "--downloader-args", "ffmpeg_i:-progress pipe:2 -nostats -stats_period 0.5"]
    if exact_cuts or gif:
        # Video can only be split cleanly at certain frames, so an exact cut re-encodes it.
        command += ["--force-keyframes-at-cuts"]
        if cut:
            command += ["--downloader-args", "ffmpeg_o:-crf 18 -preset veryfast" + drop_filters(removed_from_clip(options))]
        elif segments:
            # yt-dlp hides this ffmpeg's output, so its progress goes through a file.
            progress = os.path.join(temp_dir, "progress.txt").replace("\\", "/")
            command += ["--postprocessor-args",
                        f"ModifyChapters+ffmpeg_o:-crf 18 -preset veryfast -progress {shlex.quote(progress)} -stats_period 0.5"]
        if cut and options.get("subtitles") and not segments:
            # yt-dlp doesn't cut subtitles, so this file does it, between their download and the video's.
            removed = [[0, start or 0]] + ([[end, 1e9]] if end else [])
            command += ["--exec", "before_dl:" + own_command("--cut-subtitles", json.dumps(removed))
                        + " %(requested_subtitles.:.filepath)#q"]
    command += [str(arg) for arg in config["yt_dlp_args"]]
    return command + ["--", "https://www.youtube.com/watch?v=" + options["videoId"]]


def build_subtitle_command(options, config, temp_dir):
    """Downloads only the subtitles, as SRT, into the temporary folder."""
    language = options["subtitles"]
    return ["yt-dlp", "--ignore-config", "--no-playlist", "--no-colors", "--encoding", "utf-8", "--skip-download",
            "--write-subs", "--write-auto-subs", "--sub-format", SUBTITLE_FORMATS, "--convert-subs", "srt",
            "--sub-langs", f"{language},{language}-orig",
            "-P", "home:" + temp_dir, "-o", f"%(title).150B ({language}) [%(id)s].%(ext)s",
            *[str(arg) for arg in config["yt_dlp_args"]],
            "--", "https://www.youtube.com/watch?v=" + options["videoId"]]


def plain_text(srt):
    """The words of an SRT file, without numbers, times or styling."""
    lines = []
    for block in re.split(r"\n[ \t]*\n", srt.replace("\r", "")):
        text = re.sub(r"^\d+\n", "", block.strip())
        for line in re.sub(r"^.*-->.*\n?", "", text, count=1).splitlines():
            line = re.sub(r"<[^>]*>|\{\\[^}]*\}", "", line).strip()
            if line and (not lines or lines[-1] != line):
                lines.append(line)
    return "\n".join(lines) + "\n"


def build_lookup(options, config):
    """Prints a video's segments, for when they have to be known before the download."""
    return ["yt-dlp", "--ignore-config", "--no-playlist", "--no-colors", "--no-quiet", "--encoding", "utf-8",
            "--sponsorblock-mark", ",".join(options["skipSegments"]),
            "--print", "video:MOURA_SEGMENTS %(sponsorblock_chapters)j",
            *[str(arg) for arg in config["yt_dlp_args"]],
            "--", "https://www.youtube.com/watch?v=" + options["videoId"]]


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
        if argument in ("--starts", "--ends", "--files", "--removed"):
            current = lists.setdefault(argument, [])
        elif argument != "NA":
            current.append(argument)
    if "--removed" in lists:
        removed = json.loads(lists["--removed"][0])
    else:
        removed = [[float(start), float(end)] for start, end in zip(lists["--starts"], lists["--ends"])]
    files = [path for path in lists["--files"] if os.path.isfile(path)]
    if files:
        cut_subtitles(files[0], removed, target + os.path.splitext(files[0])[1])
    for path in files:
        os.remove(path)


def media_url(value):
    """An https address on one of Instagram's file servers, or an error."""
    # Plain characters only and nothing but a host name before the path, so ffmpeg can't read the
    # address differently than this check does.
    if not isinstance(value, str) or len(value) > 4000 or not re.fullmatch(r"[!-\[\]-~]+", value):
        raise ValueError("That isn't a valid file address.")
    parts = urlsplit(value)
    if parts.scheme != "https" or not value.startswith("https://") or not MEDIA_HOST.fullmatch(parts.netloc):
        raise ValueError("That isn't one of Instagram's files.")
    return value


def validate_media(media):
    if not isinstance(media, dict) or not isinstance(media.get("name"), str) or not MEDIA_NAME.fullmatch(media["name"]):
        raise ValueError("That isn't a valid file name.")
    if media.get("file") is not None:  # one that was handed over with POST /files
        if not isinstance(media["file"], str) or not FILE_ID.fullmatch(media["file"]):
            raise ValueError("That isn't a valid file.")
        return {"name": media["name"], "file": media["file"], "audio": None, "h264": media.get("h264") is True}
    return {
        "name": media["name"],
        "video": media_url(media.get("video")),
        # Instagram keeps the sound of its best versions in a file of its own.
        "audio": media_url(media["audio"]) if media.get("audio") else None,
        "h264": media.get("h264") is True,
    }


def validate(body):
    if not isinstance(body, dict):
        raise ValueError("Expected a JSON object.")
    options = validate_options(body)
    # Stems are kept for the mixer. Only saving one of them makes a file for the browser: all of them are a folder.
    wanted = "stems" not in options or options["stems"].get("save", "all") != "all"
    return {**options, "browser": wanted and body.get("browser") is True}


def validate_options(body):
    if body.get("media") is not None:
        options = {"media": validate_media(body["media"])}
    else:
        video_id = body.get("videoId")
        if not isinstance(video_id, str) or not VIDEO_ID.fullmatch(video_id):
            raise ValueError("That isn't a valid video ID.")
        options = {"videoId": video_id}
        if body.get("stems") is not None:
            return {**options, "stems": validate_stems(body)}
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
    if "media" in options:
        if body.get("audio") is not None:
            if body["audio"] not in AUDIO_FORMATS:
                raise ValueError("Unknown audio format.")
            options["audio"] = body["audio"]
        elif isinstance(body.get("height"), bool) or not isinstance(body.get("height"), int) or not 0 < body["height"] <= 4320:
            raise ValueError("Unknown quality.")
        else:
            options["height"] = body["height"]
        return options
    if body.get("subtitleFile") is not None:
        if body["subtitleFile"] not in ("srt", "txt"):
            raise ValueError("Unknown subtitle format.")
        if not isinstance(body.get("subtitles"), str) or not LANGUAGE.fullmatch(body["subtitles"]):
            raise ValueError("Unknown subtitle language.")
        return {"videoId": video_id, "subtitleFile": body["subtitleFile"], "subtitles": body["subtitles"]}
    if body.get("audioLanguage"):
        if not isinstance(body["audioLanguage"], str) or not LANGUAGE.fullmatch(body["audioLanguage"]):
            raise ValueError("Unknown audio language.")
        options["audioLanguage"] = body["audioLanguage"]
    skip = body.get("skipSegments") or (["sponsor"] if body.get("skipSponsors") else None)
    if skip:
        if not isinstance(skip, list) or not all(isinstance(name, str) and name in SEGMENTS for name in skip):
            raise ValueError("Unknown segment type.")
        options["skipSegments"] = [name for name in SEGMENTS if name in skip]
    cut = "start" in options or "end" in options
    if body.get("audio") is None and (cut or skip):
        # Audio can be cut anywhere, so only video ever needs re-encoding. Clips are exact unless
        # told otherwise, and always when segments are removed from them.
        exact = body.get("exactCuts") is not False if cut else body.get("exactCuts") is True
        if exact or (cut and skip) or body.get("subtitles"):  # rough cuts put subtitles out of step
            options["exactCuts"] = True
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


def media_name(options):
    """What the file made from an Instagram or TikTok video is called."""
    start, end = options.get("start"), options.get("end")
    label = f"GIF {options['gif']}px" if options.get("gif") else options.get("audio") or f"{options['height']}p"
    if start is not None or end is not None:
        label += f", {clock(start or 0)}-{clock(end) if end is not None else 'end'}"
    return f"{options['media']['name']} ({label}).{extension_of(options)}"


def extension_of(options):
    return "gif" if options.get("gif") else options.get("audio") or "mp4"


def build_media_command(options, target):
    """Builds the ffmpeg command for an Instagram video. `options` has already been validated."""
    media, audio, gif = options["media"], options.get("audio"), options.get("gif")
    source = media.get("path") or media["video"]
    start, end = options.get("start", 0), options.get("end")
    cut = "start" in options or "end" in options
    command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-progress", "pipe:1", "-nostats", "-stats_period", "0.5"]

    def add_input(url):
        times = (["-ss", str(start)] if start else []) + (["-t", str(round(end - start, 2))] if end is not None else [])
        # Read as a plain MP4 from one place, so a file can't point ffmpeg to anywhere else.
        return times + ["-protocol_whitelist", "file" if "path" in media else "https,tls,tcp,httpproxy", "-f", "mov", "-i", url]

    if gif:
        filters = (f"fps=12,scale={gif}:-2:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];"
                   "[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle")
        return command + add_input(source) + ["-filter_complex", "[0:v:0]" + filters, "-loop", "0", target]
    if audio:
        encoding = ["-c:a", "libmp3lame", "-q:a", "0"] if audio == "mp3" else ["-c:a", "aac", "-b:a", "192k"] if cut else ["-c:a", "copy"]
        return command + add_input(media["audio"] or source) + ["-map", "0:a:0", "-vn", *encoding, target]
    command += add_input(source)
    if media["audio"]:
        command += add_input(media["audio"])
    command += ["-map", "0:v:0", "-map", "1:a:0" if media["audio"] else "0:a:0?"]
    if media["h264"] and not cut:
        command += ["-c:v", "copy"]
    else:
        # The best versions are VP9, which iPhones and many apps can't play, and cuts need encoding anyway.
        command += ["-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2"]
    command += ["-c:a", "aac", "-b:a", "192k"] if cut else ["-c:a", "copy"]
    return command + ["-movflags", "+faststart", target]


# --- Stems -------------------------------------------------------------------


def stems_root(config):
    return os.path.join(os.path.expanduser(config["download_dir"]), "YouTube Stems")


def find_stems(config, video_id):
    """(folder, details) of a video's saved stems, or (None, None). Folders are called "Title [id]"."""
    root = stems_root(config)
    try:
        names = [name for name in os.listdir(root) if name.endswith(f"[{video_id}]")]
    except OSError:
        return None, None
    for name in names:
        try:
            with open(os.path.join(root, name, "stems.json"), encoding="utf-8") as file:
                details = json.load(file)
        except (OSError, ValueError):
            continue
        try:
            details["size"] = os.path.getsize(os.path.join(root, name, "stems.webm"))
        except OSError:
            continue
        return os.path.join(root, name), details
    return None, None


def sketch_stems(folder, count):
    """The stems as a tiny file with one 8 kHz channel each. It's enough to work out the waveforms, key
    and tempo, and opening it takes a browser a fraction of the memory. None when ffmpeg can't make it."""
    layout = {1: "mono", 2: "stereo", 3: "3.0", 4: "quad"}[count]
    mono = "|".join(f"c{i}=.5*c{2 * i}+.5*c{2 * i + 1}" for i in range(count))
    try:
        return subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", os.path.join(folder, "stems.webm"),
             "-af", f"pan={layout}|{mono}", "-ar", "8000", "-c:a", "libvorbis", "-q:a", "2", "-f", "ogg", "-"],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=100, check=True,
            creationflags=subprocess.CREATE_NO_WINDOW if WINDOWS else 0,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return None


def ogg_packets(data):
    at, packet = 0, b""
    while data[at:at + 4] == b"OggS":
        sizes = data[at + 27:at + 27 + data[at + 26]]
        at += 27 + len(sizes)
        for size in sizes:
            packet += data[at:at + size]
            at += size
            if size < 255:
                yield packet
                packet = b""


def skip_opus(packet, at):
    """Where the Opus packet that starts at `at` ends. It's one that carries its own length (RFC 6716, appendix B)."""
    def length(at):
        return (packet[at], at + 1) if packet[at] < 252 else (packet[at] + 4 * packet[at + 1], at + 2)

    kind = packet[at] & 3
    at += 1
    if kind < 2:  # one frame, or two of the same size
        size, at = length(at)
        return at + size * (kind + 1)
    if kind == 2:  # two frames
        first, at = length(at)
        second, at = length(at)
        return at + first + second
    head, padding = packet[at], 0
    at += 1
    while head & 64:
        at += 1
        padding += min(packet[at - 1], 254)
        if packet[at - 1] < 255:
            break
    if head & 128:
        total = 0
        for _ in range(head & 63):
            size, at = length(at)
            total += size
        return at + total + padding
    size, at = length(at)
    return at + size * (head & 63) + padding


def measure_stems(folder, count):
    """How many bytes of stems.webm each stem takes. Every packet in it holds one Opus stream per channel,
    one after the other. What belongs to none of them, under 1%, is shared out. None if it can't be read."""
    path = os.path.join(folder, "stems.webm")
    try:
        packets = ogg_packets(subprocess.run(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", path, "-map", "0:a:0", "-c", "copy", "-f", "ogg", "-"],
            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=60, check=True,
            creationflags=subprocess.CREATE_NO_WINDOW if WINDOWS else 0).stdout)
        head = next(packets)
        next(packets)  # the tags
        # Mapping family 255, a stream per channel, none of them joined: see STEMS_ENCODING.
        if head[18:] != bytes([255, 2 * count, 0, *range(2 * count)]):
            return None
        sizes = [0] * count
        for packet in packets:
            at = 0
            for channel in range(2 * count - 1):
                end = skip_opus(packet, at)
                sizes[channel // 2] += end - at
                at = end
            if at > len(packet):
                return None
            sizes[-1] += len(packet) - at
        whole = os.path.getsize(path)
        return [round(size * whole / sum(sizes)) for size in sizes]
    except (OSError, subprocess.SubprocessError, StopIteration, IndexError, ZeroDivisionError):
        return None


def show_file(path):
    """Opens the folder of a file in the system's file manager, with the file selected where that's possible."""
    if sys.platform == "darwin":
        subprocess.Popen(["open", "-R", path])
    elif WINDOWS:
        threading.Thread(target=show_in_explorer, args=(os.path.normpath(path),), daemon=True).start()
    else:
        subprocess.Popen(["xdg-open", os.path.dirname(path)])


def show_in_explorer(path):
    """Selects a file in Explorer, in a window that's already open there or a new one, and puts it in front.

    Windows opens it behind the browser otherwise, as the helper runs in the background.
    """
    from ctypes import wintypes
    user32, shell32, ole32 = (ctypes.WinDLL(name) for name in ("user32", "shell32", "ole32"))
    shell32.ILCreateFromPathW.restype = ctypes.c_void_p
    shell32.ILCreateFromPathW.argtypes = [wintypes.LPCWSTR]
    shell32.SHOpenFolderAndSelectItems.argtypes = [ctypes.c_void_p, wintypes.UINT, ctypes.c_void_p, wintypes.DWORD]
    shell32.ILFree.argtypes = [ctypes.c_void_p]
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.SetForegroundWindow.argtypes = user32.IsIconic.argtypes = user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.GetClassNameW.argtypes = user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    visitor = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.EnumWindows.argtypes = [visitor, wintypes.LPARAM]

    def explorer_windows():
        """The handle and title of each one, from front to back."""
        found = []

        def visit(window, _):
            text = ctypes.create_unicode_buffer(512)
            user32.GetClassNameW(window, text, 512)
            if text.value == "CabinetWClass" and user32.IsWindowVisible(window):
                user32.GetWindowTextW(window, text, 512)
                found.append((window, text.value))
            return True

        user32.EnumWindows(visitor(visit), 0)
        return found

    before = {window for window, _ in explorer_windows()}
    ole32.CoInitialize(None)
    try:
        item = shell32.ILCreateFromPathW(path)
        failed = not item or shell32.SHOpenFolderAndSelectItems(item, 0, None, 0)
        shell32.ILFree(item)
    finally:
        ole32.CoUninitialize()
    if failed:
        # One string: Explorer wants the quotes around the path only. Paths can't contain quotes.
        subprocess.Popen(f'explorer /select,"{path}"')

    name = os.path.basename(os.path.dirname(path))
    window = None
    started = time.monotonic()
    while not window and time.monotonic() - started < 6:
        time.sleep(0.03)
        windows = explorer_windows()
        window = next((window for window, title in windows if window not in before or name in title), None)
        if not window and windows and not failed and time.monotonic() - started > 2:
            window = windows[0][0]  # one that was open already, with a translated title, such as Downloads
    if not window:
        return
    if user32.IsIconic(window):
        user32.ShowWindow(window, 9)  # SW_RESTORE
    # Windows only lets the program with the last input choose the window in front. A mouse event that does
    # nothing is enough for that, and if it isn't, the Alt key is.
    user32.mouse_event(0, 0, 0, 0, None)
    user32.SetForegroundWindow(window)
    time.sleep(0.05)
    if user32.GetForegroundWindow() != window:
        user32.keybd_event(0x12, 0, 0, None)
        user32.SetForegroundWindow(window)
        user32.keybd_event(0x12, 0, 2, None)


def delete_stems(config, video_id):
    folder, _ = find_stems(config, video_id)
    if not folder:
        return False
    remove_file(os.path.join(folder, "stems.json"))
    remove_file(os.path.join(folder, "stems.webm"))
    try:
        os.rmdir(folder)  # stays if there's anything else in it
    except OSError:
        pass
    return True


def safe_name(text):
    """A title as a file name that works on every system, at most 150 bytes long."""
    text = re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f]', "_", text).encode("utf-8", "ignore")[:150].decode("utf-8", "ignore")
    return text.strip(" .") or "Video"


def splitter_python():
    return os.path.join(SPLITTER_DIR, "env", *(("Scripts", "python.exe") if WINDOWS else ("bin", "python")))


def splitter_ready():
    """The marker is written last, so a stopped installation doesn't count."""
    try:
        with open(os.path.join(SPLITTER_DIR, "ready"), encoding="utf-8") as file:
            return file.read() == " ".join(SPLITTER_PACKAGES) and os.path.exists(splitter_python())
    except OSError:
        return False


def splitter_env():
    """Keeps everything the splitter downloads in its own folder."""
    return {**os.environ, "TORCH_HOME": os.path.join(SPLITTER_DIR, "models"), "HF_HOME": os.path.join(SPLITTER_DIR, "models"),
            "HF_HUB_DISABLE_TELEMETRY": "1", "PYTORCH_ENABLE_MPS_FALLBACK": "1", "PYTHONUTF8": "1"}


def uv_build():
    machine = {"amd64": "x86_64", "aarch64": "arm64"}.get(platform.machine().lower(), platform.machine().lower())
    build = UV_BUILDS.get((sys.platform, "x86_64" if WINDOWS else machine))
    if not build:
        raise ValueError("Splitting songs doesn't work on this kind of computer.")
    return build


def curl_program():
    """Comes with Windows, macOS and nearly every Linux, and checks certificates the way the system does.
    Python's own check on Windows fails when an expired certificate is left in the system's list."""
    own = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "curl.exe")
    return own if WINDOWS and os.path.exists(own) else shutil.which("curl") or "curl"


def unpack_uv(archive, checksum):
    """Takes uv out of its archive, once that's known to be the right one, and returns its path."""
    with open(archive, "rb") as file:
        if hashlib.sha256(file.read()).hexdigest() != checksum:
            raise ValueError("The splitter's installer didn't download correctly. Try again.")
    program = "uv.exe" if WINDOWS else "uv"
    target = os.path.join(SPLITTER_DIR, program)
    if archive.endswith(".zip"):
        with zipfile.ZipFile(archive) as pack:
            content = pack.read(next(name for name in pack.namelist() if name.rsplit("/", 1)[-1] == program))
    else:
        with tarfile.open(archive) as pack:
            content = pack.extractfile(next(item for item in pack.getmembers() if item.name.rsplit("/", 1)[-1] == program)).read()
    with open(target, "wb") as file:
        file.write(content)
    os.chmod(target, 0o755)
    remove_file(archive)
    return target


def split_command(arguments):
    """Runs in the splitter's own Python: --split <input> <output>, both raw 44.1 kHz floats, the
    output with two channels per stem. Without files, it only fetches the model."""
    import numpy  # pylint: disable=import-outside-toplevel
    import torch
    from demucs.api import Separator

    if WINDOWS:
        # An expired certificate left in Windows' list breaks Python's own check, so use the usual public ones.
        import ssl
        import certifi
        ssl._create_default_https_context = lambda: ssl.create_default_context(cafile=certifi.where())
    if hasattr(os, "nice"):
        os.nice(5)  # the computer stays usable meanwhile
    separator = Separator(model=SPLITTER_MODEL, device="cpu")
    if not arguments:
        return
    audio = torch.from_numpy(numpy.fromfile(arguments[0], dtype="<f4").reshape(-1, 2).T.copy())

    def report(progress):
        if progress["state"] == "end" and progress["audio_length"]:
            print(f"MOURA_SPLIT {progress['segment_offset'] / progress['audio_length']:.3f}", flush=True)

    device = "cuda" if torch.cuda.is_available() else "mps" if torch.backends.mps.is_available() else "cpu"
    separator.update_parameter(device=device, callback=report)
    try:
        _, parts = separator.separate_tensor(audio)
    except Exception:  # such as a graphics card with too little memory
        if device == "cpu":
            raise
        separator.update_parameter(device="cpu")
        _, parts = separator.separate_tensor(audio)
    mixed = numpy.concatenate([parts[part].cpu().numpy() for part in STEMS.values()])
    mixed.T.astype("<f4").tofile(arguments[1])


def validate_stems(body):
    """{"split": true, "kbps": 96}, {"save": stem} or {"save": "all"}."""
    stems = body["stems"]
    if not isinstance(stems, dict):
        raise ValueError("That isn't a valid request.")
    if stems.get("split") is True:
        kbps = stems.get("kbps", STEMS_KBPS[0])
        if isinstance(kbps, bool) or kbps not in STEMS_KBPS:
            raise ValueError("Unknown quality.")
        return {"split": True, "kbps": kbps}
    if not isinstance(stems.get("save"), str) or stems["save"] not in (*STEMS, "all"):
        raise ValueError("Unknown stem.")
    return {"save": stems["save"]}


# One Opus track holds every stem, two channels each, so a browser plays them in step. Mapping
# family 255 keeps the channels apart instead of treating them as surround sound.
STEMS_ENCODING = ["-ar", "48000", "-c:a", "libopus", "-mapping_family", "255"]


def remove_file(path):
    try:
        os.remove(path)
    except OSError:
        pass


def number(text):
    try:
        return float(text)
    except ValueError:
        return None


class Job:
    splitting = threading.Lock()  # one at a time, since each uses most of the computer

    def __init__(self, options, config):
        self.id = secrets.token_hex(8)
        self.options = options
        self.config = config
        # With "browser", the file is made in a folder of its own, and the browser downloads it from
        # /downloads/<key>. The key is a secret that works once, since that request can't carry the token.
        self.key = secrets.token_urlsafe(24) if options.get("browser") else None
        self.out_dir = tempfile.mkdtemp(prefix="moura-out-") if self.key else None
        if self.out_dir:
            self.config = {**config, "download_dir": self.out_dir}
        self.download_dir = os.path.expanduser(config["download_dir"])
        self.name = media_name(options) if options.get("media") else None  # YouTube's comes from yt-dlp
        self.made = False  # the file is complete
        self.picked_up = False  # the browser asked for it
        self.changed = threading.Condition()  # tells when either of those changes, or the job ends
        self.sent = None  # whether the browser got all of it
        self.state = "starting"  # starting, downloading, cutting, converting, splitting, processing, done, error, cancelled
        self.percent = 0
        self.step = None  # what yt-dlp is doing before the download starts
        self.clip_wanted = "start" in options or "end" in options
        end = options.get("end", options.get("duration"))
        self.clip_seconds = end - options.get("start", 0) if end and ("start" in options or "end" in options) else None
        if options.get("media") and (end or 0) > options.get("start", 0):
            self.clip_seconds = end - options.get("start", 0)  # ffmpeg does all of the work, so it's all counted in seconds
        self.clip_done = 0
        self.half = bool(options.get("exactCuts") and options.get("skipSegments")) and not self.clip_wanted  # downloading is only half of the work
        self.converting = False  # the second half of making a GIF
        self.speed = None
        self.eta = None
        self.file = None
        self.error = None
        self.no_stream = False  # ffmpeg found nothing to work with, such as a video without sound
        self.finished_at = None
        self.process = None
        self.streams = 1
        self.stream = 0
        self.last_bytes = 0
        self.last_line = ""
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
            if self.options.get("media"):
                code = self.save_media(temp_dir)
            elif self.options.get("subtitleFile"):
                code = self.save_subtitles(temp_dir)
            elif self.options.get("stems"):
                code = self.make_stems(temp_dir)
            else:
                code = 0
            if self.clip_wanted and self.options.get("skipSegments"):
                self.options["removed"] = []
                self.step = "Looking up segments to skip"
                code = self.run_program(build_lookup(self.options, self.config))
                skipped = sum(last - first for first, last in removed_from_clip(self.options))
                if self.clip_seconds:
                    self.clip_seconds -= skipped
                    if code == 0 and self.clip_seconds < 0.1:
                        code, self.error = 1, "Everything in this cut is marked to be skipped."
            if code == 0 and not any(self.options.get(kind) for kind in ("subtitleFile", "media", "stems")):
                code = self.run_program(build_command(self.options, self.config, temp_dir))
            if code == 0 and self.file and self.options.get("gif") and not self.options.get("media"):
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
            parts = removed_from_clip(self.options)
            if code == 0 and self.file and self.options.get("audio") and parts:
                code = self.drop_from_audio(parts, temp_dir)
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
            if code == 0 and self.file and self.key and not self.hand_over():
                return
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
            tool = "ffmpeg" if self.options.get("media") else "yt-dlp"
            self.state, self.error = "error", f"{tool} isn't installed, or isn't on the helper's PATH."
        except Exception as error:  # the job must always end in a state the page can show
            self.state, self.error = "error", str(error)
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)
            if self.options.get("media", {}).get("path"):
                remove_file(self.options["media"]["path"])
            if self.out_dir:
                shutil.rmtree(self.out_dir, ignore_errors=True)
            self.finished_at = time.time()
            self.tell()

    def tell(self):
        with self.changed:
            self.changed.notify_all()

    def hand_over(self):
        """Waits until the browser has the finished file. False if it was cancelled."""
        with self.lock:
            if self.state == "cancelled":
                return False
            self.state = "processing"
        with self.changed:
            self.name = self.name or os.path.basename(self.file)
            self.made = True
            self.changed.notify_all()
            self.changed.wait_for(lambda: self.picked_up or self.state == "cancelled", PICK_UP_SECONDS)
            if self.picked_up:
                self.changed.wait_for(lambda: self.sent is not None)
            else:
                self.key = None  # too late for the browser now
        if self.state == "cancelled" or self.sent is False:
            self.state = "cancelled"
            return False
        if self.sent is None:
            # The browser never came, so the file is kept the way it was without it.
            target = os.path.join(self.download_dir, os.path.basename(self.file))
            shutil.move(self.file, target)
            self.file = target
        return True

    def pick_up(self):
        """For the browser's request: True once, to whoever comes first."""
        with self.changed:
            if self.picked_up or not self.key or not self.name or not self.running:
                return False
            self.picked_up = True
            self.changed.notify_all()
            return True

    def finish_sending(self, complete):
        if not complete:
            self.cancel()
        with self.changed:
            self.sent = complete
            self.changed.notify_all()

    def save_media(self, temp_dir):
        options = self.options
        made = os.path.join(temp_dir, "out." + extension_of(options))
        self.step = "Reading the video" if "path" in options["media"] else "Connecting to Instagram's servers"
        code = self.run_program(build_media_command(options, made))
        if code == 0:
            target = os.path.join(os.path.expanduser(self.config["download_dir"]), self.name)
            shutil.move(made, target)
            self.file = target
        elif code is not None:
            self.error = ("This video has no sound." if self.no_stream else
                          "ffmpeg couldn't read the video." if "path" in options["media"] else
                          "ffmpeg couldn't read the video. Instagram's links expire, so reload the page and try again.")
        return code

    def save_subtitles(self, temp_dir):
        code = self.run_program(build_subtitle_command(self.options, self.config, temp_dir))
        if code != 0:
            return code
        found = sorted(glob.glob(os.path.join(glob.escape(temp_dir), "*.srt")), key=len)
        if not found:
            self.error = "YouTube has no subtitles in that language for this video."
            return 1
        # "Title (en) [id].en.srt" -> "Title (en) [id].srt"
        name = os.path.basename(found[0]).rsplit(".", 2)[0] + "." + self.options["subtitleFile"]
        target = os.path.join(os.path.expanduser(self.config["download_dir"]), name)
        if self.options["subtitleFile"] == "txt":
            with open(found[0], encoding="utf-8") as file:
                text = plain_text(file.read())
            with open(found[0], "w", encoding="utf-8") as file:
                file.write(text)
        shutil.move(found[0], target)
        self.file = target
        return 0

    def make_stems(self, temp_dir):
        wanted = self.options["stems"]
        if wanted.get("save") == "all":
            return self.save_all_stems(temp_dir)
        if wanted.get("save"):
            return self.save_stem(wanted["save"], temp_dir)
        mix = os.path.join(temp_dir, "stems.webm")
        self.step = "Waiting for another song to finish"
        while not self.splitting.acquire(timeout=0.5):
            if self.state == "cancelled":
                return None
        try:
            self.step = None
            code = 0 if splitter_ready() else self.install_splitter()
            code = self.split_song(mix, temp_dir) if code == 0 else code
        finally:
            self.splitting.release()
        if code != 0:
            return code
        with self.lock:
            if self.state == "cancelled":
                return None
            folder = find_stems(self.config, self.options["videoId"])[0]
            folder = folder or os.path.join(stems_root(self.config), f"{self.name} [{self.options['videoId']}]")
            os.makedirs(folder, exist_ok=True)
            remove_file(os.path.join(folder, "stems.json"))  # it describes the old ones
            self.file = os.path.join(folder, "stems.webm")
            shutil.move(mix, self.file)
            with open(os.path.join(folder, "stems.json"), "w", encoding="utf-8") as file:
                json.dump({"stems": list(STEMS), "title": self.name, "made": int(time.time()), "kbps": wanted["kbps"]}, file, ensure_ascii=False)
        return 0

    def install_splitter(self):
        self.step = "Installing the splitter, just this once"
        shutil.rmtree(SPLITTER_DIR, ignore_errors=True)
        os.makedirs(SPLITTER_DIR, exist_ok=True)  # Windows keeps files that are in use
        env = {**splitter_env(), "UV_CACHE_DIR": os.path.join(SPLITTER_DIR, "cache"), "UV_PYTHON_INSTALL_DIR": os.path.join(SPLITTER_DIR, "python"),
               "UV_NO_CONFIG": "1", "UV_NO_PROGRESS": "1"}
        name, checksum = uv_build()
        archive, folder = os.path.join(SPLITTER_DIR, name), os.path.join(SPLITTER_DIR, "env")
        try:
            code = self.run_program([curl_program(), "-fsSL", "--proto", "=https", "--retry", "3", "--connect-timeout", "30", "-o", archive, UV_URL + name])
        except FileNotFoundError:
            self.error = "Installing the splitter needs curl. Install it, then try again."
            return 1
        if code != 0:
            if code is not None:
                self.error = f"Couldn't download the splitter from github.com. Check your connection and try again. {self.last_line}"[:400]
            return code
        uv = unpack_uv(archive, checksum)
        # "auto" picks the build for this computer's graphics card, and the small one without it.
        for command in ([uv, "venv", "--clear", "--managed-python", "--python", "3.12", folder],
                        [uv, "pip", "install", "--python", splitter_python(), "--torch-backend", "auto", *SPLITTER_PACKAGES],
                        [splitter_python(), os.path.abspath(__file__), "--split"]):
            if command[-1] == "--split":
                self.step = "Downloading the splitter's model, just this once"
            code = self.run_program(command, env)
            if code and command[0] == uv:
                # uv brings its own certificates. Some antivirus programs and companies need the system's.
                code = self.run_program(command, {**env, "UV_SYSTEM_CERTS": "1", "UV_NATIVE_TLS": "1"})
            if code != 0:
                if code is not None:
                    self.error = f"The splitter couldn't be installed. Check your connection and try again. {self.last_line}"[:400]
                return code
        shutil.rmtree(os.path.join(SPLITTER_DIR, "cache"), ignore_errors=True)
        with open(os.path.join(SPLITTER_DIR, "ready"), "w", encoding="utf-8") as file:
            file.write(" ".join(SPLITTER_PACKAGES))
        return 0

    def split_song(self, mix, temp_dir):
        self.step = "Getting the song"
        code = self.run_program([
            "yt-dlp", "--ignore-config", "--no-playlist", "--newline", "--no-quiet", "--no-colors", "--encoding", "utf-8",
            "-f", "ba/b", "--match-filters", f"!is_live & duration<=?{STEMS_MAX_SECONDS}",
            "-P", temp_dir, "-o", "%(title).150B [%(id)s].%(ext)s", "--print", "after_move:MOURA_FILE %(filepath)s",
            *[str(arg) for arg in self.config["yt_dlp_args"]],
            "--", "https://www.youtube.com/watch?v=" + self.options["videoId"]])
        song, self.file = self.file, None
        if code == 0 and not song:
            self.error = f"Only videos of up to {STEMS_MAX_SECONDS // 60} minutes can be split."
            return 1
        if code != 0:
            return code
        self.name = safe_name(os.path.basename(song).rsplit(" [", 1)[0])
        raw, split = os.path.join(temp_dir, "song.raw"), os.path.join(temp_dir, "split.raw")
        quiet = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
        code = self.run_program([*quiet, "-i", song, "-map", "0:a:0", "-t", str(STEMS_MAX_SECONDS), "-f", "f32le", "-ar", "44100", "-ac", "2", raw])
        if code == 0:
            self.step = "Starting the splitter"
            code = self.run_program([splitter_python(), os.path.abspath(__file__), "--split", raw, split], {**splitter_env(), "HF_HUB_OFFLINE": "1"}, gentle=True)
            if code:
                self.error = f"The splitter couldn't split this song. {self.last_line}"[:400]
        if code == 0:
            self.state = "processing" if self.state != "cancelled" else self.state
            code = self.run_program([*quiet, "-f", "f32le", "-ar", "44100", "-ac", str(2 * len(STEMS)), "-i", split,
                                     *STEMS_ENCODING, "-b:a", f"{self.options['stems']['kbps'] * len(STEMS)}k", mix])
        if code:
            self.error = self.error or "ffmpeg couldn't read the song."
        return code

    def save_stem(self, stem, temp_dir):
        # Not self.config, whose folder is a temporary one when the file goes to the browser.
        folder, details = find_stems({"download_dir": self.download_dir}, self.options["videoId"])
        if not folder or stem not in details["stems"]:
            self.error = "That stem isn't here any more."
            return 1
        first = 2 * details["stems"].index(stem)
        self.name = f"{details['title']} ({stem}).mp3"
        made = os.path.join(temp_dir, "out.mp3")
        code = self.run_program(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", os.path.join(folder, "stems.webm"),
                                 "-af", f"pan=stereo|c0=c{first}|c1=c{first + 1}", "-c:a", "libmp3lame", "-q:a", "0", made])
        if code == 0:
            self.file = os.path.join(os.path.expanduser(self.config["download_dir"]), self.name)
            shutil.move(made, self.file)
        elif code is not None:
            self.error = "ffmpeg couldn't save the stem."
        return code

    def save_all_stems(self, temp_dir):
        """Every stem as an MP3, in a folder named after the song in the download folder."""
        folder, details = find_stems(self.config, self.options["videoId"])
        if not folder:
            self.error = "The stems aren't here any more."
            return 1
        source = os.path.join(folder, "stems.webm")
        try:
            self.clip_seconds = float(subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", source],
                stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20, check=True,
                creationflags=subprocess.CREATE_NO_WINDOW if WINDOWS else 0).stdout)
        except (OSError, ValueError, subprocess.SubprocessError):
            pass  # no percentage then
        self.converting = True
        names = [f"{details['title']} ({stem}).mp3" for stem in details["stems"]]
        command = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-progress", "pipe:2", "-nostats", "-stats_period", "0.5", "-i", source]
        for index, name in enumerate(names):
            command += ["-map", "0:a:0", "-af", f"pan=stereo|c0=c{2 * index}|c1=c{2 * index + 1}", "-c:a", "libmp3lame", "-q:a", "0",
                        os.path.join(temp_dir, name)]
        code = self.run_program(command)
        if code:
            self.error = "ffmpeg couldn't save the stems."
        if code != 0:
            return code
        with self.lock:
            if self.state == "cancelled":
                return None
            # With the id, like the videos' own files, so two songs with the same title don't mix.
            target = os.path.join(self.download_dir, f"{details['title']} [{self.options['videoId']}]")
            os.makedirs(target, exist_ok=True)
            for name in names:
                shutil.move(os.path.join(temp_dir, name), os.path.join(target, name))
            self.file = target
        return 0

    def drop_from_audio(self, parts, temp_dir):
        """Joins what's left of an audio clip without encoding it again."""
        source = self.file.replace("\\", "/").replace("'", "'\\''")
        lines, position = ["ffconcat version 1.0"], 0
        for first, last in parts + [[None, None]]:
            if first is None or first - position > 0.05:
                lines += [f"file '{source}'", f"inpoint {position:.3f}"] + ([f"outpoint {first:.3f}"] if first is not None else [])
            position = last
        if self.clip_seconds and self.options.get("end", self.options.get("duration", 1e9)) - self.options.get("start", 0) - parts[-1][1] < 0.05:
            lines = lines[:-2]  # the clip ends with a skipped part
        listing = os.path.join(temp_dir, "parts.txt")
        with open(listing, "w", encoding="utf-8") as file:
            file.write("\n".join(lines) + "\n")
        merged = os.path.join(temp_dir, "merged" + os.path.splitext(self.file)[1])
        code = self.run_program(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", listing,
                                 "-i", self.file, "-map", "0:a", "-map_metadata", "1", "-c", "copy", merged])
        if code == 0:
            shutil.move(merged, self.file)
        elif code is not None:
            self.error = "ffmpeg couldn't remove the skipped parts."
        return code

    def run_program(self, command, env=None, gentle=False):
        """gentle: lets other programs go first on Windows. Elsewhere, split_command does that itself."""
        # Its own process group, so cancelling stops ffmpeg too. No console window on Windows.
        if WINDOWS:
            new_group = {"creationflags": subprocess.CREATE_NO_WINDOW | (subprocess.BELOW_NORMAL_PRIORITY_CLASS if gentle else 0)}
        else:
            new_group = {"start_new_session": True}
        with self.lock:
            if self.state == "cancelled":
                return None
            self.process = subprocess.Popen(
                command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace", env=env, **new_group,
            )
        for line in self.process.stdout:
            self.read_line(line.strip())
        return self.process.wait()

    def watch_exact_cuts(self, path):
        """Follows ffmpeg's progress file while it re-encodes the video, the second half of the bar."""
        duration = self.clip_seconds or self.options.get("duration")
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
        self.last_line = line or self.last_line
        if line.startswith("MOURA_SPLIT "):
            if self.state != "cancelled":
                self.state = "splitting"
                self.percent = max(self.percent, min(round(float(line.split()[1]) * 100, 1), 99))
        elif line.startswith("MOURA_PROGRESS "):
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
                if self.options.get("media"):
                    self.state = "converting" if self.options.get("gif") else "cutting" if self.clip_wanted else "downloading"
                else:
                    self.state = "converting" if self.converting else "cutting"
                percent = min(self.clip_done / self.clip_seconds, 1) * 100
                if self.half:
                    percent = percent / 2
                elif self.options.get("gif") and not self.options.get("media"):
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
        elif line.startswith("MOURA_SEGMENTS "):
            text = line.split(" ", 1)[1]
            found = [] if text == "NA" else json.loads(text) or []
            self.options["removed"] = [[part["start_time"], part["end_time"]] for part in found]
        elif line.startswith("MOURA_FORMATS "):
            try:
                self.streams = max(1, len(json.loads(line.split(" ", 1)[1]) or []))
            except (ValueError, TypeError):
                self.streams = 1
        elif line.startswith("MOURA_NAME "):
            # Known before the download, when it still has the first format's extension.
            stem = os.path.splitext(os.path.basename(line.split(" ", 1)[1]))[0]
            self.name = f"{stem}.{extension_of(self.options)}"
        elif line.startswith("MOURA_FILE "):
            self.file = line.split(" ", 1)[1]
        elif "matches no streams" in line:
            self.no_stream = True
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
        self.tell()

    def reveal(self):
        if self.state != "done" or self.sent or not os.path.exists(self.file):
            return False
        show_file(self.file)
        return True

    def as_dict(self):
        return {
            "id": self.id, "state": self.state, "percent": self.percent, "step": self.step, "speed": self.speed,
            "eta": self.eta, "error": self.error,
            "file": os.path.basename(self.file) if self.file else None,
            # Not while the browser has it, or may still get it: then the browser picks the folder.
            "folder": os.path.basename(os.path.dirname(self.file)) if self.file and not self.key else None,
            "download": f"/downloads/{self.key}" if self.key and self.name and not self.picked_up and self.running else None,
            "browser": self.picked_up,
        }


# --- Connecting a userscript ---------------------------------------------------


def can_ask():
    """Whether this computer can show the pop-up."""
    if WINDOWS or sys.platform == "darwin":
        return True
    return bool((os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")) and (shutil.which("zenity") or shutil.which("kdialog")))


def ask_to_connect(app):
    """Asks the person at this computer. True only if they allow it. `app` is one of APPS."""
    question = f"Allow the {app} userscript in your browser to download with this helper?\n\nOnly allow it if you just pressed Connect."
    if WINDOWS:
        # Yes and No, a question mark, No as the default, on top of other windows.
        flags = 0x4 | 0x20 | 0x100 | 0x1000 | 0x40000
        return ctypes.windll.user32.MessageBoxTimeoutW(None, question, NAME, flags, 0, ASK_SECONDS * 1000) == 6
    if sys.platform == "darwin":
        script = (f"display dialog {json.dumps(question, ensure_ascii=False)} with title {json.dumps(NAME)} "
                  f'buttons {{"Don\'t Allow", "Allow"}} default button "Don\'t Allow" giving up after {ASK_SECONDS}')
        shown = subprocess.run(["osascript", "-e", script], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        return shown.returncode == 0 and "button returned:Allow" in shown.stdout and "gave up:true" not in shown.stdout
    if shutil.which("zenity"):
        command = ["zenity", "--question", "--default-cancel", "--no-markup", f"--title={NAME}", f"--text={question}", f"--timeout={ASK_SECONDS}"]
    else:
        command = ["kdialog", "--title", NAME, "--warningyesno", question]
    try:
        return subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=ASK_SECONDS + 5).returncode == 0
    except subprocess.TimeoutExpired:
        return False


# --- HTTP --------------------------------------------------------------------


class Helper(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = not WINDOWS  # there it would let two helpers share the port

    def __init__(self, config):
        self.config = config
        self.jobs = {}
        self.jobs_lock = threading.Lock()
        self.asking = threading.Lock()  # one pop-up at a time
        self.files = {}  # id -> (path, when it came), until a job takes it
        self.files_dir = tempfile.mkdtemp(prefix="moura-files-")
        super().__init__(("127.0.0.1", config["port"]), Handler)

    def add_file(self, stream, length):
        """Keeps a file the userscript hands over, for sites that only give it to the browser."""
        with self.jobs_lock:
            for key, (path, came) in list(self.files.items()):
                if time.time() - came > KEEP_FILE_SECONDS:
                    del self.files[key]
                    remove_file(path)
        key = secrets.token_hex(8)
        path = os.path.join(self.files_dir, key)
        try:
            with open(path, "wb") as file:
                while length:
                    chunk = stream.read(min(length, 1 << 20))
                    if not chunk:
                        raise ValueError("The file didn't arrive in full.")
                    file.write(chunk)
                    length -= len(chunk)
        except BaseException:
            remove_file(path)
            raise
        with self.jobs_lock:
            self.files[key] = (path, time.time())
        return key

    def stems_job(self, video_id):
        """The job that's making this video's stems, if there is one."""
        return next((job for job in self.jobs.values() if job.running and job.state != "cancelled" and job.options.get("videoId") == video_id
                     and job.options.get("stems") and not job.options["stems"].get("save")), None)

    def add_job(self, options):
        with self.jobs_lock:
            now = time.time()
            self.jobs = {key: job for key, job in self.jobs.items()
                         if job.running or now - job.finished_at < KEEP_FINISHED_SECONDS}
            if sum(job.running for job in self.jobs.values()) >= MAX_RUNNING:
                return None
            if options.get("media", {}).get("file"):
                path, _ = self.files.pop(options["media"]["file"], (None, None))
                if not path:
                    raise ValueError("That file isn't here any more. Try again.")
                options["media"]["path"] = path
            stems = options.get("stems", {})
            if stems and not stems.get("save"):
                running = self.stems_job(options["videoId"])
                if running:
                    return running
            job = Job(options, self.config)
            self.jobs[job.id] = job
        job.start()
        return job


class Handler(BaseHTTPRequestHandler):
    server_version = "YtDlpHelper"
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

    def local(self):
        port = self.server.server_address[1]
        # The Host check stops DNS rebinding; there are no CORS headers on purpose.
        if self.headers.get("Host") not in (f"127.0.0.1:{port}", f"localhost:{port}"):
            self.reply(403, {"error": "Forbidden."})
            return False
        return True

    def from_userscript(self):
        """For the two requests that work without the token. Websites can't make them: their browser
        would ask first whether the extra header is fine, and nothing here says so."""
        if not self.local():
            return False
        if self.headers.get("X-Moura-Helper") != "1" or self.headers.get("Origin", "").startswith("http"):
            self.reply(403, {"error": "Forbidden."})
            return False
        return True

    def connect(self):
        try:
            length = int(self.headers.get("Content-Length", 0))
            body = json.loads(self.rfile.read(length)) if 0 < length <= 1024 else None
        except ValueError:
            body = None
        app = body.get("app") if isinstance(body, dict) else None
        if not isinstance(app, str) or app not in APPS:
            self.reply(400, {"error": "Unknown userscript."})
        elif not can_ask():
            self.reply(501, {"error": "This computer can't show the question."})
        elif not self.server.asking.acquire(blocking=False):
            self.reply(429, {"error": "The question is already open on your computer."})
        else:
            try:
                allowed = ask_to_connect(app)
            finally:
                self.server.asking.release()
            if allowed:
                self.reply(200, {"token": self.server.config["token"]})
            else:
                self.reply(403, {"error": "It wasn't allowed on your computer."})

    def allowed(self):
        if not self.local():
            return False
        expected = "Bearer " + self.server.config["token"]
        given = self.headers.get("Authorization", "")
        if not hmac.compare_digest(given.encode(), expected.encode()):
            self.reply(401, {"error": "Wrong token."})
            return False
        return True

    def send_download(self):
        """Gives the browser a file, from its own request, which can't carry the token.

        It answers before the file is ready, so the download shows up at once and stays there while
        the file is being made. Nothing else can get it: the key is a secret, and works once."""
        key = self.path[len("/downloads/"):]
        job = next((job for job in list(self.server.jobs.values())
                    if job.key and hmac.compare_digest(job.key.encode(), key.encode())), None)
        if not job or not job.pick_up():
            self.reply(404, {"error": "Not found."})
            return
        complete = False
        try:
            complete = self.stream_file(job)
        except OSError:
            pass  # the browser went away
        finally:
            job.finish_sending(complete)
            self.close_connection = True
            if not complete:
                # A plain close would look like the end of the file. A reset shows as a failed download.
                self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("hh" if WINDOWS else "ii", 1, 0))
                self.connection.close()

    def stream_file(self, job):
        self.connection.settimeout(None)  # a paused download can wait as long as it likes
        self.protocol_version = "HTTP/1.1"
        self.send_response(200)
        self.send_header("Content-Type", "application/octet-stream")
        plain = re.sub(r'[^ -~]|["\\%]', "_", job.name)
        self.send_header("Content-Disposition", f"attachment; filename=\"{plain}\"; filename*=UTF-8''{quote(job.name, safe='')}")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        size = os.path.getsize(job.file) if job.made else None
        if size is None:
            self.send_header("Transfer-Encoding", "chunked")
        else:
            self.send_header("Content-Length", str(size))
        self.end_headers()
        while not job.made:
            with job.changed:
                job.changed.wait_for(lambda: job.made or not job.running, 0.5)
            if not job.running or job.state == "cancelled" or self.browser_left():
                return False
        with open(job.file, "rb") as file:
            while True:
                chunk = file.read(1 << 18)
                if job.state == "cancelled":
                    return False
                if size is None:
                    self.wfile.write(b"%x\r\n%s\r\n" % (len(chunk), chunk))  # an empty one ends the file
                elif chunk:
                    self.wfile.write(chunk)
                if not chunk:
                    return True

    def browser_left(self):
        """Whether the browser closed the connection, which it does when the download is cancelled there."""
        if not select.select([self.connection], [], [], 0)[0]:
            return False
        return not self.connection.recv(1, socket.MSG_PEEK)

    def stems_id(self, action=""):
        match = re.fullmatch(r"/stems/([A-Za-z0-9_-]{11})" + action, self.path)
        return match and match.group(1)

    def send_stems(self, video_id):
        folder, _ = find_stems(self.server.config, video_id)
        if not folder:
            self.reply(404, {"error": "Not found."})
            return
        with open(os.path.join(folder, "stems.webm"), "rb") as file:
            size = os.fstat(file.fileno()).st_size
            # In parts, since userscript managers are slow to hand over one large file.
            part = re.fullmatch(r"bytes=(\d{1,12})-(\d{1,12})", self.headers.get("Range", ""))
            first, last = (int(part[1]), min(int(part[2]), size - 1)) if part else (0, size - 1)
            if first > last:
                self.reply(416, {"error": "That part isn't in the file."})
                return
            self.send_response(206 if part else 200)
            self.send_header("Content-Type", "audio/webm")
            self.send_header("Content-Length", str(last - first + 1))
            if part:
                self.send_header("Content-Range", f"bytes {first}-{last}/{size}")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            file.seek(first)
            left = last - first + 1
            while left:
                chunk = file.read(min(left, 1 << 18))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def send_sketch(self, video_id):
        folder, details = find_stems(self.server.config, video_id)
        sketch = sketch_stems(folder, len(details["stems"])) if folder else None
        if not sketch:
            self.reply(500 if folder else 404, {"error": "ffmpeg couldn't read the stems." if folder else "Not found."})
            return
        self.send_response(200)
        self.send_header("Content-Type", "audio/ogg")
        self.send_header("Content-Length", str(len(sketch)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(sketch)

    def find_job(self, action=""):
        match = re.fullmatch(r"/jobs/([0-9a-f]{16})" + action, self.path)
        job = self.server.jobs.get(match.group(1)) if match else None
        if not job:
            self.reply(404, {"error": "Not found."})
        return job

    def do_GET(self):
        if self.path == "/hello":
            if self.from_userscript():
                self.reply(200, {"name": NAME, "version": VERSION, "canConnect": can_ask()})
            return
        if self.path.startswith("/downloads/"):
            if self.local():
                self.send_download()
            return
        if not self.allowed():
            return
        if self.path == "/status":
            missing = [tool for tool in ("yt-dlp", "ffmpeg") if not shutil.which(tool)]
            if not any(shutil.which(tool) for tool in ("deno", "node", "bun", "qjs")):
                missing.append("deno")
            self.reply(200, {"version": VERSION, "features": FEATURES, "missing": missing, "splitter": splitter_ready()})
            return
        if self.stems_id():
            _, details = find_stems(self.server.config, self.stems_id())
            job = self.server.stems_job(self.stems_id())
            self.reply(200, {"saved": details, "job": job.as_dict() if job else None})
            return
        if self.stems_id("/audio"):
            self.send_stems(self.stems_id("/audio"))
            return
        if self.stems_id("/sketch"):
            self.send_sketch(self.stems_id("/sketch"))
            return
        if self.stems_id("/sizes"):
            folder, details = find_stems(self.server.config, self.stems_id("/sizes"))
            sizes = measure_stems(folder, len(details["stems"])) if folder else None
            self.reply(200 if folder else 404, {"sizes": sizes} if folder else {"error": "Not found."})
            return
        job = self.find_job()
        if job:
            self.reply(200, job.as_dict())

    def do_POST(self):
        if self.path == "/connect":
            if self.from_userscript():
                self.connect()
            return
        if not self.allowed():
            return
        if self.path == "/files":
            try:
                length = int(self.headers.get("Content-Length", 0))
                if not 0 < length <= MAX_FILE_BYTES:
                    raise ValueError("Bad file size.")
                self.reply(201, {"id": self.server.add_file(self.rfile, length)})
            except (ValueError, OSError) as error:
                self.close_connection = True
                self.reply(400, {"error": str(error)})
            return
        if self.stems_id("/reveal"):
            folder, _ = find_stems(self.server.config, self.stems_id("/reveal"))
            if not folder:
                self.reply(404, {"error": "The stems aren't there any more."})
                return
            try:
                show_file(os.path.join(folder, "stems.webm"))
                self.reply(200, {})
            except OSError:
                self.reply(500, {"error": f"No file manager found. The stems are in {folder}"})
            return
        if self.path != "/jobs":
            job = self.find_job("/reveal")
            if job:
                shown = job.reveal()
                self.reply(200 if shown else 410, {} if shown else {"error": "The file was moved or deleted."})
            return
        try:
            length = int(self.headers.get("Content-Length", 0))
            if not 0 < length <= 16384:
                raise ValueError("Bad request size.")
            job = self.server.add_job(validate(json.loads(self.rfile.read(length))))
        except ValueError as error:
            self.reply(400, {"error": str(error)})
            return
        if job:
            self.reply(201, job.as_dict())
        else:
            self.reply(429, {"error": f"{MAX_RUNNING} downloads are already running. Wait for one to finish."})

    def do_DELETE(self):
        if not self.allowed():
            return
        if self.stems_id():
            deleted = delete_stems(self.server.config, self.stems_id())
            self.reply(200 if deleted else 404, {} if deleted else {"error": "Not found."})
            return
        job = self.find_job()
        if job:
            job.cancel()
            self.reply(200, job.as_dict())


def name_process():
    """Linux lets a process name itself; macOS and Windows go by the program's file name."""
    if sys.platform.startswith("linux"):
        try:
            ctypes.CDLL(None).prctl(15, b"yt-dlp-helper", 0, 0, 0)  # 15 is PR_SET_NAME
        except (OSError, AttributeError):
            pass


def main():
    os.environ["PATH"] = os.path.join(HERE, "bin") + os.pathsep + os.environ.get("PATH", "")
    if len(sys.argv) > 1 and sys.argv[1] in ("--cut-subtitles", "--take-subtitles"):
        subtitle_command(sys.argv[1:])
        return
    if len(sys.argv) > 1 and sys.argv[1] == "--split":
        split_command(sys.argv[2:])
        return
    config = load_config()
    if "--token" in sys.argv:
        print(config["token"])
        return
    name_process()
    helper = Helper(config)
    print(f"{NAME} {VERSION} on http://127.0.0.1:{config['port']}", flush=True)

    def stop(*_):
        for job in list(helper.jobs.values()):
            job.cancel()
        threading.Thread(target=helper.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    try:
        helper.serve_forever()
    finally:
        shutil.rmtree(helper.files_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
