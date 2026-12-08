/**
 * Is other media playing on this machine — a video in a browser, a music
 * app? The game's music makes way for it (src/scripts/Sound.js listens to
 * GET /api/media-events; GET /api/media-status asks once).
 *
 * **Windows only.** Its media controls (the Global System Media Transport
 * Controls: what the volume flyout and the keyboard's play/pause key work
 * through) list every app that is playing media and whether it is playing. A
 * small Windows PowerShell script looks at them every POLL_MS (a look takes a
 * twentieth of a millisecond) and prints the sessions that are playing, as a
 * line of JSON, the moment that changes (and every few seconds besides); what
 * each says it is playing is read again twice a second. This side tells every
 * page listening at once (`watchMedia`), so the music goes within a tenth of
 * a second or so of the video starting. The script runs while a page listens
 * or has asked lately (stopped IDLE_MS after), and stops by itself if this
 * process goes. Elsewhere, where the script cannot run (Windows before 1809),
 * or with WW_MEDIA_WATCH=0, `supported` is false and the music plays as it
 * always did.
 *
 * The game's own music must not count: the desktop app keeps it out of the
 * media controls (electron/main.js), and in a browser it is named as Wonder
 * World's (`navigator.mediaSession`), so the page can tell it from the rest.
 * What is reported is each playing session's app and the title and artist it
 * gives — never sent anywhere; it goes to the page on this machine.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';

const POLL_MS   = 100;       // how often the script looks at the media controls
const PROPS_EVERY = 5;       // … and reads again what the playing ones say they are, every this many looks
const BEAT_EVERY  = 50;      // … and says it all again, unchanged, every this many (that it is still there)
const IDLE_MS   = 20000;     // nobody has listened or asked for this long: the script is stopped
const FAILS_MAX = 3;         // the script died this many times without a word: it cannot run here

const SCRIPT = (parentPid) => String.raw`
$ErrorActionPreference = 'Stop'
try { $parent = [System.Diagnostics.Process]::GetProcessById(${parentPid}) } catch { $parent = $null }
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation${'`'}1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); if (-not $task.Wait(1500)) { return $null }; $task.Result }
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$mgr = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
$props = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]
$lastKey = $null; $json = '[]'; $n = 0
while ($null -eq $parent -or -not $parent.HasExited) {
    $playing = @(); $key = ''
    foreach ($s in $mgr.GetSessions()) {
        if ([int]$s.GetPlaybackInfo().PlaybackStatus -eq 4) { $playing += $s; $key += [string]$s.SourceAppUserModelId + ';' }
    }
    $n++
    # Which apps are playing changed: say so now. What they say they are playing (a browser's tab can change) is read again now and then.
    if ($key -ne $lastKey -or ($playing.Count -gt 0 -and $n % ${PROPS_EVERY} -eq 0) -or $n % ${BEAT_EVERY} -eq 0) {
        $list = @()
        foreach ($s in $playing) {
            $title = ''; $artist = ''
            try { $p = Await ($s.TryGetMediaPropertiesAsync()) $props; if ($p) { $title = $p.Title; $artist = $p.Artist } } catch {}
            $list += [ordered]@{ app = [string]$s.SourceAppUserModelId; title = [string]$title; artist = [string]$artist }
        }
        $now = ConvertTo-Json -Compress -Depth 3 -InputObject @($list)
        if ($now -ne $json -or $key -ne $lastKey -or $n % ${BEAT_EVERY} -eq 0) { [Console]::Out.WriteLine($now); [Console]::Out.Flush() }
        $json = $now; $lastKey = $key
    }
    Start-Sleep -Milliseconds ${POLL_MS}
}
`;

const state = {
    child: null,
    playing: [],          // [{ app, title, artist }] — the sessions playing, as last reported
    ready: false,         // the script has reported since it was started
    fails: 0,
    lastAsk: 0,
    idleTimer: null,
    listeners: new Set(), // pages listening (watchMedia)
};
const disabled = process.platform !== 'win32' || process.env.WW_MEDIA_WATCH === '0';
const unsupported = () => disabled || state.fails >= FAILS_MAX;

function powershell() {
    return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

const status = () => unsupported() ? { supported: false, ready: false, playing: [] } : { supported: true, ready: state.ready, playing: state.playing };
let _lastSent = '';
function tell(force = false) {
    const s = status(), text = JSON.stringify(s);
    if (!force && text === _lastSent) return;
    _lastSent = text;
    for (const fn of state.listeners) { try { fn(s); } catch { /* a page gone */ } }
}

function start() {
    if (state.child || unsupported()) return;
    const encoded = Buffer.from(SCRIPT(process.pid), 'utf16le').toString('base64');
    let child;
    try {
        child = spawn(powershell(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
                      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
        state.fails = FAILS_MAX;
        tell();
        return;
    }
    state.child = child;
    state.ready = false;
    let spoke = false, buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (text) => {
        buf += text;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line) continue;
            try {
                const list = JSON.parse(line);
                if (!Array.isArray(list)) continue;
                state.playing = list.filter(s => s && typeof s === 'object').slice(0, 16).map(s => ({
                    app: String(s.app ?? '').slice(0, 200), title: String(s.title ?? '').slice(0, 200), artist: String(s.artist ?? '').slice(0, 200),
                }));
                state.ready = spoke = true;
                tell();
            } catch { /* not a line of ours */ }
        }
    });
    child.stderr.resume();          // read and dropped: an error shows as the script stopping
    child.on('error', () => {});
    child.on('exit', () => {
        if (state.child === child) { state.child = null; state.ready = false; state.playing = []; }
        if (!spoke) state.fails++;
        tell();
        // Still wanted, and it can still run: again.
        if (state.listeners.size && !unsupported()) setTimeout(start, 500);
    });
}

function stop() {
    const child = state.child;
    state.child = null;
    state.ready = false;
    state.playing = [];
    try { child?.kill(); } catch { /* gone */ }
}

process.on('exit', stop);

/** Keep the script while it is wanted; stop it IDLE_MS after it last was. */
function keep() {
    state.lastAsk = Date.now();
    start();
    if (state.idleTimer) return;
    state.idleTimer = setInterval(() => {
        if (state.listeners.size || Date.now() - state.lastAsk < IDLE_MS) return;
        stop();
        clearInterval(state.idleTimer);
        state.idleTimer = null;
    }, 5000);
    state.idleTimer.unref?.();
}

/** What is playing, once: { supported, ready, playing: [{ app, title, artist }] }. Asking keeps the watch going a while. */
export function mediaStatus() {
    if (!unsupported()) keep();
    return status();
}

/**
 * Listen: `fn(status)` now and on every change, for as long as the listener
 * is kept; the script runs meanwhile. Returns a function that stops listening.
 */
export function watchMedia(fn) {
    state.listeners.add(fn);
    if (!unsupported()) keep();
    try { fn(status()); } catch { /* a page gone */ }
    return () => { state.listeners.delete(fn); state.lastAsk = Date.now(); };
}
