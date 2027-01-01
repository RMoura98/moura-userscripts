# Installs (or updates) yt-dlp Helper, for the YouTube, Instagram and TikTok Downloader and
# YouTube Stems userscripts, on Windows.
# No administrator rights needed.
#
#   Install or update:  irm https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/yt-dlp-helper/install.ps1 | iex
#   Uninstall:          $env:MOURA_UNINSTALL=1, then the same command

# A function, and "throw" instead of "exit", because "iex" runs this in the user's own window.
function Install-YtDlpHelper {
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'  # the progress bar makes downloads very slow
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    $source = 'https://raw.githubusercontent.com/RMoura98/moura-userscripts/main/helpers/yt-dlp-helper/server.py'
    $dir = Join-Path $env:LOCALAPPDATA 'yt-dlp-helper'
    $bin = Join-Path $dir 'bin'
    $server = Join-Path $dir 'server.py'
    $shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'yt-dlp Helper.lnk'
    # What it was called before December 2026, when it was only for YouTube.
    $oldDir = Join-Path $env:LOCALAPPDATA 'moura-youtube-downloader'
    $oldShortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'YouTube Downloader helper.lnk'

    function Stop-Helper {
        # Also the programs it runs, since Windows can't replace a file that's in use.
        Get-CimInstance Win32_Process | Where-Object {
            ($_.Name -like 'python*' -and ($_.CommandLine -like '*\yt-dlp-helper\server.py*' -or $_.CommandLine -like '*\moura-youtube-downloader\*')) -or
            $_.ExecutablePath -like '*\yt-dlp-helper\*' -or $_.ExecutablePath -like '*\moura-youtube-downloader\*'
        } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    }

    # The version of the helper that answers the browser, or nothing. Waits for it to start.
    function Get-RunningVersion($port) {
        foreach ($try in 1..20) {
            try { return (Invoke-RestMethod "http://127.0.0.1:$port/hello" -Headers @{ 'X-Moura-Helper' = '1' } -TimeoutSec 3).version } catch { Start-Sleep -Milliseconds 500 }
        }
    }

    # The full path of a working Python 3, or nothing. The Microsoft Store placeholder prints no path.
    function Find-Python {
        foreach ($candidate in @(@('py', '-3'), @('python'), @('python3'))) {
            if (-not (Get-Command $candidate[0] -ErrorAction SilentlyContinue)) { continue }
            $arguments = @($candidate | Select-Object -Skip 1) + @('-c', 'import sys; print(sys.executable if sys.version_info >= (3, 8) else str())')
            try { $path = & $candidate[0] @arguments 2>$null | Select-Object -First 1 } catch { $path = $null }
            if ($path -and (Test-Path $path)) { return $path }
        }
    }

    # Downloads a zip and puts the named programs from it in the bin folder.
    function Install-FromZip($url, $names) {
        $temp = Join-Path ([IO.Path]::GetTempPath()) ('moura-' + [guid]::NewGuid())
        New-Item -ItemType Directory $temp | Out-Null
        try {
            Invoke-WebRequest $url -OutFile "$temp\download.zip" -UseBasicParsing
            Expand-Archive "$temp\download.zip" "$temp\files"
            Get-ChildItem "$temp\files" -Recurse -File | Where-Object { $names -contains $_.Name } |
                ForEach-Object { Copy-Item $_.FullName $bin -Force }
        } finally {
            Remove-Item $temp -Recurse -Force -ErrorAction SilentlyContinue
        }
    }

    if ($env:MOURA_UNINSTALL) {
        $env:MOURA_UNINSTALL = $null
        Stop-Helper
        foreach ($path in @($shortcut, $dir, $oldShortcut, $oldDir)) { if (Test-Path $path) { Remove-Item $path -Recurse -Force } }
        Write-Host 'Helper removed, with its own copies of yt-dlp, ffmpeg and deno.'
        return
    }

    $python = Find-Python
    if (-not $python) {
        if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
            throw 'Python 3 is needed first: https://www.python.org/downloads/'
        }
        Write-Host 'Installing Python...'
        winget install --id Python.Python.3.13 --exact --scope user --accept-source-agreements --accept-package-agreements | Out-Host
        $env:Path = [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine')
        $python = Find-Python
        if (-not $python) { throw 'Python was installed, but this window cannot see it yet. Open a new PowerShell window and run the command again.' }
    }

    Stop-Helper
    Start-Sleep -Milliseconds 500
    New-Item -ItemType Directory $dir -Force | Out-Null
    # The settings and programs move along, so the token and folder stay the same.
    if (Test-Path $oldDir) {
        foreach ($name in @('config.json', 'bin')) {
            if ((Test-Path "$oldDir\$name") -and -not (Test-Path "$dir\$name")) { Move-Item "$oldDir\$name" "$dir\$name" }
        }
        Remove-Item $oldDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    if (Test-Path $oldShortcut) { Remove-Item $oldShortcut -Force }
    New-Item -ItemType Directory $bin -Force | Out-Null

    Write-Host 'Downloading yt-dlp and deno...'
    Invoke-WebRequest 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile "$bin\yt-dlp.exe" -UseBasicParsing
    Install-FromZip 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip' @('deno.exe')
    if (-not (Test-Path "$bin\ffmpeg.exe") -and -not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
        Write-Host 'Downloading ffmpeg (this one is large)...'
        Install-FromZip 'https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip' @('ffmpeg.exe', 'ffprobe.exe')
    }
    Invoke-WebRequest $source -OutFile $server -UseBasicParsing
    $token = & $python $server --token
    if (-not $token) { throw 'The helper could not create its settings.' }

    # pythonw runs without a window. The shortcut starts the helper at every login.
    $pythonw = Join-Path (Split-Path $python) 'pythonw.exe'
    if (-not (Test-Path $pythonw)) { $pythonw = $python }
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
    $link.TargetPath = $pythonw
    $link.Arguments = "`"$server`""
    $link.WorkingDirectory = $dir
    $link.WindowStyle = 7
    $link.Description = 'yt-dlp Helper'
    $link.Save()
    Start-Process $pythonw -ArgumentList "`"$server`"" -WorkingDirectory $dir -WindowStyle Hidden

    # An older copy that kept running would hold the port, and the browser would go on asking for this update.
    $version = [regex]::Match((Get-Content $server -Raw), '(?m)^VERSION = "([^"]+)"').Groups[1].Value
    $port = (Get-Content (Join-Path $dir 'config.json') -Raw | ConvertFrom-Json).port
    $running = Get-RunningVersion $port
    if ($running -ne $version) {
        if ($running) { throw "An older helper ($running) is still running, so $version could not start. Restart your computer, then run this command again." }
        throw "The helper was installed, but it does not answer. Restart your computer, then run this command again."
    }

    Set-Clipboard $token
    Write-Host ''
    Write-Host "yt-dlp Helper $version is installed and running."
    Write-Host 'Go back to the download dialog in your browser and press Connect.'
    Write-Host ''
    Write-Host 'If there is no Connect button, paste this token there instead, and keep it private (it is on your clipboard too):'
    Write-Host $token
}

Install-YtDlpHelper
