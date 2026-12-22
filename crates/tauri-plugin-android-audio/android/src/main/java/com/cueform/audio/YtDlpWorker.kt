package com.cueform.audio

import android.content.Context
import android.util.Log
import org.json.JSONObject
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.IOException
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.concurrent.atomic.AtomicLong

private const val WORKER_TAG = "CueformYtDlpWorker"
private const val PROTO_PREFIX = "__AGYTDLP__:"
private const val WORKER_READY_TIMEOUT_MS = 20_000L
private const val DEFAULT_RESOLVE_TIMEOUT_MS = YtDlpPolicy.TOTAL_BUDGET_MS

internal class YtDlpExtractionException(message: String) : Exception(message)

/**
 * Persistent `libpython.so` + `libqjs.so` worker process for fast, cached `yt-dlp` extraction.
 *
 * Avoids ~1.7s Python cold-boot per song, keeps YouTube cookies and extractors warm in RAM,
 * persists preprocessed EJS player solvers on disk, and keeps a persistent QuickJS daemon alive.
 */
internal class YtDlpWorker(
    private val appContext: Context,
    val name: String,
) {
    private val processLock = Any()
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val abortGeneration = AtomicLong(0L)

    /** The response future of the request currently waiting on the worker's stdout, if any. */
    @Volatile
    private var pendingResponse: java.util.concurrent.Future<JSONObject>? = null

    @Volatile
    private var process: Process? = null
    private var stdinWriter: BufferedWriter? = null
    private var stdoutReader: BufferedReader? = null

    @Volatile
    private var isShutdown = false

    /**
     * Pre-boots the Python + QuickJS daemon so the first stream resolution has no cold-start delay.
     */
    fun warmUp() {
        if (isShutdown) return
        synchronized(processLock) {
            if (!isShutdown) {
                ensureStartedLocked()
            }
        }
    }

    /**
     * Aborts the resolution in flight, if any, leaving idle warm workers intact. Never waits for a
     * worker that is still starting (this runs on the command thread): that request is flagged and
     * gives up once the start is done.
     */
    fun abortIfBusy() {
        abortGeneration.incrementAndGet()
        // A request is only sent once the start is over, so processLock is free here.
        val pending = pendingResponse
        if (pending != null && !pending.isDone) {
            Log.d(WORKER_TAG, "[$name] aborting in-flight resolution")
            pending.cancel(true)
            destroyProcess()
        }
    }

    /**
     * Resolves a YouTube URL to a direct audio stream JSON object (`url`, `mimeType`, `bitrate`, `headers`).
     */
    fun resolve(
        url: String,
        cookie: String?,
        timeoutMs: Long = DEFAULT_RESOLVE_TIMEOUT_MS,
    ): JSONObject {
        if (isShutdown) {
            throw IOException("YtDlpWorker[$name] is shut down")
        }

        val generation = abortGeneration.get()
        val startedAt = System.nanoTime()
        try {
            val (writer, reader) = synchronized(processLock) {
                ensureStartedLocked()
                Pair(
                    stdinWriter ?: throw IOException("YtDlpWorker[$name] missing stdin"),
                    stdoutReader ?: throw IOException("YtDlpWorker[$name] missing stdout"),
                )
            }

            if (abortGeneration.get() != generation) {
                throw IOException("yt-dlp resolution superseded")
            }

            val req = JSONObject().apply {
                put("url", url)
                if (!cookie.isNullOrBlank()) {
                    put("cookie", cookie)
                } else {
                    put("cookie", JSONObject.NULL)
                }
            }

            val responseFuture = ioExecutor.submit(Callable<JSONObject> {
                writer.write(req.toString())
                writer.newLine()
                writer.flush()
                readProtocolLine(reader, "resolve($name)")
            })

            pendingResponse = responseFuture
            // An abort that arrived while the request was being queued saw nothing to cancel.
            if (abortGeneration.get() != generation) {
                responseFuture.cancel(true)
                destroyProcess()
                throw IOException("yt-dlp resolution superseded")
            }
            val response = try {
                // A cold start counts against the caller's budget too.
                val left = timeoutMs - (System.nanoTime() - startedAt) / 1_000_000
                responseFuture.get(left.coerceAtLeast(1_000L), TimeUnit.MILLISECONDS)
            } catch (e: TimeoutException) {
                responseFuture.cancel(true)
                destroyProcess()
                throw IOException("yt-dlp worker timed out after ${timeoutMs}ms", e)
            } catch (e: Exception) {
                destroyProcess()
                val cause = e.cause ?: e
                throw IOException("yt-dlp worker failed: ${cause.message}", cause)
            }

            if (!response.optBoolean("ok", false)) {
                val errMsg = response.optString("error", "yt-dlp resolution failed")
                throw YtDlpExtractionException(errMsg)
            }
            return response
        } finally {
            pendingResponse = null
        }
    }

    /**
     * Terminates the worker process so the next call starts fresh (e.g. after updating `yt-dlp`).
     */
    fun restart() {
        destroyProcess()
    }

    /**
     * Permanently shuts down the worker and its child processes.
     */
    fun shutdown() {
        isShutdown = true
        destroyProcess()
        ioExecutor.shutdownNow()
    }

    private fun ensureStartedLocked() {
        val current = process
        if (current != null && isProcessAlive(current) && stdinWriter != null && stdoutReader != null) {
            return
        }

        destroyProcessLocked()

        val libDir = File(appContext.applicationInfo.nativeLibraryDir)
        val pythonBin = File(libDir, "libpython.so")
        val qjsBin = File(libDir, "libqjs.so")
        val ffmpegBin = File(libDir, "libffmpeg.so")

        val baseDir = File(appContext.noBackupFilesDir, "youtubedl-android")
        val pythonUsr = File(baseDir, "packages/python/usr")
        val ytdlpZip = File(baseDir, "yt-dlp/yt-dlp")

        if (!pythonBin.exists() || !qjsBin.exists() || !ytdlpZip.exists() || !pythonUsr.exists()) {
            throw IOException(
                "yt-dlp native binaries not initialized (python=${pythonBin.exists()}, qjs=${qjsBin.exists()}, zip=${ytdlpZip.exists()})"
            )
        }

        val cacheDir = File(appContext.cacheDir, "ytdlp-cache").apply { mkdirs() }
        val scriptFile = ensureScriptsWritten(appContext.cacheDir)

        val pb = ProcessBuilder(pythonBin.absolutePath, "-u", scriptFile.absolutePath)
        pb.directory(appContext.cacheDir)
        pb.redirectErrorStream(false)

        val env = pb.environment()
        env["PYTHONHOME"] = pythonUsr.absolutePath
        env["LD_LIBRARY_PATH"] = "${pythonUsr.absolutePath}/lib:${libDir.absolutePath}"
        env["SSL_CERT_FILE"] = "${pythonUsr.absolutePath}/etc/tls/cert.pem"
        env["PYTHONPATH"] = ytdlpZip.absolutePath
        env["TMPDIR"] = appContext.cacheDir.absolutePath
        env["HOME"] = appContext.cacheDir.absolutePath
        env["AGMUSIC_QJS_BIN"] = qjsBin.absolutePath
        env["AGMUSIC_FFMPEG_BIN"] = ffmpegBin.absolutePath
        env["AGMUSIC_CACHE_DIR"] = cacheDir.absolutePath
        env["AGMUSIC_CACHE_PARENT"] = appContext.cacheDir.absolutePath
        env["AGMUSIC_WORKER_NAME"] = name
        env["AGMUSIC_QJS_DAEMON_JS"] = File(appContext.cacheDir, "agmusic_qjs_daemon_$name.js").absolutePath

        Log.i(WORKER_TAG, "[$name] starting persistent yt-dlp worker")
        val proc = pb.start()
        val writer = BufferedWriter(OutputStreamWriter(proc.outputStream, Charsets.UTF_8))
        val reader = BufferedReader(InputStreamReader(proc.inputStream, Charsets.UTF_8))

        val stderrThread = Thread {
            try {
                BufferedReader(InputStreamReader(proc.errorStream, Charsets.UTF_8)).use { errReader ->
                    var line: String?
                    while (errReader.readLine().also { line = it } != null) {
                        val trimmed = line?.trim().orEmpty()
                        if (trimmed.isNotEmpty()) {
                            Log.d(WORKER_TAG, "[$name/py] $trimmed")
                        }
                    }
                }
            } catch (_: Exception) {
            }
        }.apply {
            isDaemon = true
            start()
        }
        // Keep reference unused warning away while allowing GC once stream closes
        stderrThread.name = "ytdlp-err-$name"

        val readyFuture = ioExecutor.submit(Callable<JSONObject> {
            readProtocolLine(reader, "startup($name)")
        })

        val readyObj = try {
            readyFuture.get(WORKER_READY_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        } catch (e: Exception) {
            readyFuture.cancel(true)
            runCatching { proc.destroyForcibly() }
            throw IOException("YtDlpWorker[$name] failed to initialize: ${e.message}", e)
        }

        if (!readyObj.optBoolean("ready", false)) {
            runCatching { proc.destroyForcibly() }
            throw IOException("YtDlpWorker[$name] rejected startup: $readyObj")
        }

        process = proc
        stdinWriter = writer
        stdoutReader = reader
        Log.i(WORKER_TAG, "[$name] persistent yt-dlp worker ready (yt-dlp ${readyObj.optString("version", "?")})")
    }

    private fun readProtocolLine(reader: BufferedReader, contextLabel: String): JSONObject {
        while (true) {
            val line = reader.readLine()
                ?: throw IOException("YtDlpWorker[$name] EOF during $contextLabel")
            if (line.startsWith(PROTO_PREFIX)) {
                val payload = line.substring(PROTO_PREFIX.length)
                return JSONObject(payload)
            }
            if (line.isNotBlank()) {
                Log.d(WORKER_TAG, "[$name/stdout] $line")
            }
        }
    }

    private fun destroyProcess() {
        synchronized(processLock) {
            destroyProcessLocked()
        }
    }

    private fun destroyProcessLocked() {
        // Kill first: closing a BufferedReader while another thread is blocked in readLine()
        // waits on that reader's lock, which would deadlock while holding processLock.
        // Killing the process makes the blocked readLine() return EOF and release the lock.
        process?.let { proc ->
            runCatching { proc.destroyForcibly() }
        }
        runCatching { stdinWriter?.close() }
        runCatching { stdoutReader?.close() }
        stdinWriter = null
        stdoutReader = null
        process = null
    }

    private fun isProcessAlive(proc: Process): Boolean {
        return try {
            proc.exitValue()
            false
        } catch (_: IllegalThreadStateException) {
            true
        }
    }

    companion object {
        private val scriptLock = Any()

        private fun ensureScriptsWritten(cacheDir: File): File {
            synchronized(scriptLock) {
                val pyFile = File(cacheDir, "agmusic_ytdlp_worker.py")
                val existing = if (pyFile.exists()) runCatching { pyFile.readText() }.getOrNull() else null
                if (existing != PYTHON_WORKER_SCRIPT) {
                    pyFile.writeText(PYTHON_WORKER_SCRIPT)
                }
                return pyFile
            }
        }

        private const val PYTHON_WORKER_SCRIPT = """import collections
import ctypes
import hashlib
import json
import os
import signal
import subprocess
import sys
import tempfile
import threading
import urllib.parse

# Redirect accidental library prints to stderr; only write protocol frames to _proto_out.
_proto_out = sys.stdout
sys.stdout = sys.stderr

def _emit(obj):
    _proto_out.write("__AGYTDLP__:" + json.dumps(obj) + "\n")
    _proto_out.flush()

import yt_dlp
import yt_dlp_ejs.yt.solver as _ejs_solver
from yt_dlp.extractor.youtube.jsc._builtin import ejs
from yt_dlp.extractor.youtube.jsc.provider import (
    JsChallengeProviderError,
    JsChallengeProviderResponse,
    JsChallengeResponse,
    JsChallengeType,
    NChallengeOutput,
    SigChallengeOutput,
)

QJS_BIN = os.environ["AGMUSIC_QJS_BIN"]
CACHE_DIR = os.environ["AGMUSIC_CACHE_DIR"]
CACHE_PARENT = os.environ.get("AGMUSIC_CACHE_PARENT") or CACHE_DIR
WORKER_NAME = os.environ.get("AGMUSIC_WORKER_NAME", "worker")
QJS_DAEMON_PATH = os.environ["AGMUSIC_QJS_DAEMON_JS"]

QJS_DAEMON_JS = _ejs_solver.lib() + r'''
Object.assign(globalThis, (lib && lib.lib) || lib || {});
function require(name) {
    const result = ((lib && lib.lib) || lib)[name];
    if (!result) {
        throw "Missing library: " + name;
    }
    return result;
}
if (typeof structuredClone !== "function") {
    function structuredClone(x) { return JSON.parse(JSON.stringify(x)); }
}
''' + _ejs_solver.core() + r'''
const __runJsc = typeof jsc === "function" ? jsc : (jsc && typeof jsc.default === "function" ? jsc.default : null);
if (!__runJsc) {
    throw new Error("yt_dlp_ejs core did not expose jsc solver function");
}
const __PP = Object.create(null);
std.out.puts("READY\n");
std.out.flush();
let line;
while ((line = std.in.getline()) !== null) {
    if (!line) continue;
    try {
        const msg = JSON.parse(line);
        const key = msg.player_url;
        let pp = __PP[key] || msg.preprocessed_player;
        if (!pp) {
            const out = __runJsc({
                type: "player",
                player: msg.player,
                requests: msg.requests,
                output_preprocessed: true,
            });
            if (out.type === "result" && out.preprocessed_player) {
                __PP[key] = out.preprocessed_player;
            }
            std.out.puts(JSON.stringify(out) + "\n");
            std.out.flush();
            continue;
        }
        __PP[key] = pp;
        // Run __runJsc({type: "preprocessed"}) cleanly per track because YouTube solver closures mutate state.
        const out = __runJsc({
            type: "preprocessed",
            preprocessed_player: pp,
            requests: msg.requests,
        });
        std.out.puts(JSON.stringify(out) + "\n");
        std.out.flush();
    } catch (err) {
        std.out.puts(JSON.stringify({ type: "error", error: String(err) }) + "\n");
        std.out.flush();
    }
}
'''

with open(QJS_DAEMON_PATH, "w", encoding="utf-8") as _df:
    _df.write(QJS_DAEMON_JS)

def _pdeathsig():
    try:
        ctypes.CDLL("libc.so").prctl(1, signal.SIGKILL)
    except Exception:
        pass

_qjs_proc = None
_qjs_loaded_players = set()

_QJS_IO_TIMEOUT_S = 30

def _qjs_readline(proc, timeout=_QJS_IO_TIMEOUT_S):
    # A hung QuickJS solver would block readline() forever. Read on a helper thread, and if no
    # line arrives within `timeout` seconds kill the daemon and raise instead of blocking.
    box = {}
    def _read():
        try:
            box["line"] = proc.stdout.readline()
        except Exception as exc:
            box["error"] = exc
    _reader_thread = threading.Thread(target=_read, daemon=True)
    _reader_thread.start()
    _reader_thread.join(timeout)
    if _reader_thread.is_alive():
        try:
            proc.kill()
        except Exception:
            pass
        raise JsChallengeProviderError(f"QuickJS daemon did not answer within {timeout}s")
    if "error" in box:
        raise box["error"]
    return box.get("line") or ""

def _ensure_qjs_proc():
    global _qjs_proc, _qjs_loaded_players
    if _qjs_proc is not None and _qjs_proc.poll() is None:
        return _qjs_proc
    if _qjs_proc is not None:
        try:
            _qjs_proc.kill()
        except Exception:
            pass
    _qjs_loaded_players = set()
    proc = subprocess.Popen(
        [QJS_BIN, "--std", QJS_DAEMON_PATH],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=sys.stderr,
        text=True,
        preexec_fn=_pdeathsig,
    )
    ready = _qjs_readline(proc, 20).strip()
    if ready != "READY":
        try:
            proc.kill()
        except Exception:
            pass
        raise RuntimeError(f"QuickJS daemon failed to start: {ready!r}")
    _qjs_proc = proc
    return proc

def _player_cache_file(cache_section, player_url):
    digest = hashlib.sha256(player_url.encode("utf-8")).hexdigest()[:32]
    sec_dir = os.path.join(CACHE_DIR, cache_section)
    os.makedirs(sec_dir, exist_ok=True)
    return sec_dir, os.path.join(sec_dir, f"pp_{digest}.json")

def _prune_player_cache(sec_dir, keep=3):
    try:
        entries = [
            os.path.join(sec_dir, f)
            for f in os.listdir(sec_dir)
            if f.startswith("pp_") and f.endswith(".json")
        ]
        if len(entries) <= keep:
            return
        entries.sort(key=lambda p: os.path.getmtime(p), reverse=True)
        for old_path in entries[keep:]:
            try:
                os.remove(old_path)
            except Exception:
                pass
    except Exception:
        pass

def _load_pp_disk(cache_section, player_url):
    try:
        _, path = _player_cache_file(cache_section, player_url)
        if not os.path.exists(path):
            return None
        with open(path, "r", encoding="utf-8") as f:
            obj = json.load(f)
        return obj.get("preprocessed_player")
    except Exception:
        return None

def _save_pp_disk(cache_section, player_url, pp):
    try:
        sec_dir, path = _player_cache_file(cache_section, player_url)
        tmp_path = f"{path}.{os.getpid()}.tmp"
        with open(tmp_path, "w", encoding="utf-8") as f:
            json.dump({"preprocessed_player": pp}, f)
        os.replace(tmp_path, path)
        _prune_player_cache(sec_dir, keep=3)
    except Exception:
        pass

def _fast_bulk_solve(self, requests):
    grouped = collections.defaultdict(list)
    for req in requests:
        grouped[req.input.player_url].append(req)

    for player_url, grp in grouped.items():
        json_reqs = [
            {"type": r.type.value, "challenges": r.input.challenges}
            for r in grp
        ]
        proc = _ensure_qjs_proc()
        if player_url in _qjs_loaded_players:
            payload = {"player_url": player_url, "requests": json_reqs}
        else:
            pp = _load_pp_disk(self._CACHE_SECTION, player_url)
            if pp:
                payload = {
                    "player_url": player_url,
                    "preprocessed_player": pp,
                    "requests": json_reqs,
                }
            else:
                vid = next((r.video_id for r in grp), None)
                player = self._get_player(vid, player_url)
                payload = {
                    "player_url": player_url,
                    "player": player,
                    "requests": json_reqs,
                }

        raw_line = None
        try:
            proc.stdin.write(json.dumps(payload) + "\n")
            proc.stdin.flush()
            raw_line = _qjs_readline(proc)
        except JsChallengeProviderError:
            # Timed out waiting on the daemon: do not retry, surface the error.
            raise
        except Exception:
            raw_line = None

        if not raw_line:
            # Daemon died or returned EOF; restart once and retry with full player payload if needed
            try:
                proc.kill()
            except Exception:
                pass
            globals()["_qjs_proc"] = None
            proc = _ensure_qjs_proc()
            if "player" not in payload and "preprocessed_player" not in payload:
                pp = _load_pp_disk(self._CACHE_SECTION, player_url)
                if pp:
                    payload["preprocessed_player"] = pp
                else:
                    vid = next((r.video_id for r in grp), None)
                    payload["player"] = self._get_player(vid, player_url)
            proc.stdin.write(json.dumps(payload) + "\n")
            proc.stdin.flush()
            raw_line = _qjs_readline(proc)

        if not raw_line:
            raise JsChallengeProviderError("QuickJS daemon returned empty response")

        out = json.loads(raw_line)
        if out.get("type") == "error":
            raise JsChallengeProviderError(out["error"])

        _qjs_loaded_players.add(player_url)
        if out.get("preprocessed_player"):
            _save_pp_disk(self._CACHE_SECTION, player_url, out["preprocessed_player"])

        for req, resp_data in zip(grp, out["responses"]):
            if resp_data["type"] == "error":
                yield JsChallengeProviderResponse(req, None, resp_data["error"])
            else:
                result_obj = (
                    NChallengeOutput(resp_data["data"])
                    if req.type is JsChallengeType.N
                    else SigChallengeOutput(resp_data["data"])
                )
                yield JsChallengeProviderResponse(
                    req, JsChallengeResponse(req.type, result_obj)
                )

ejs.EJSBaseJCP._real_bulk_solve = _fast_bulk_solve

class _NullLogger:
    def debug(self, msg): pass
    def info(self, msg): pass
    def warning(self, msg): pass
    def error(self, msg): pass

_ydl_cache = collections.OrderedDict()

def _write_netscape_cookie_temp(raw_cookie):
    fd, path = tempfile.mkstemp(
        prefix=f"yt_cookies_{WORKER_NAME}_",
        suffix=".txt",
        dir=CACHE_PARENT,
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write("# Netscape HTTP Cookie File\n")
            for part in raw_cookie.split(";"):
                if "=" not in part:
                    continue
                name, value = part.split("=", 1)
                name = name.strip()
                value = value.strip()
                if not name or not value:
                    continue
                f.write(f".youtube.com\tTRUE\t/\tTRUE\t0\t{name}\t{value}\n")
                f.write(f".music.youtube.com\tTRUE\t/\tTRUE\t0\t{name}\t{value}\n")
    except Exception:
        try:
            os.remove(path)
        except Exception:
            pass
        raise
    return path

def _get_ydl(mode, raw_cookie):
    cookie_key = hashlib.sha256(raw_cookie.encode("utf-8")).hexdigest() if raw_cookie else ""
    key = (mode, cookie_key)
    existing = _ydl_cache.get(key)
    if existing is not None:
        _ydl_cache.move_to_end(key)
        return existing

    ex_args = {"skip": ["hls", "dash", "translated_subs"]}
    if mode == "fast":
        ex_args["player_client"] = ["tv_samsung"]

    opts = {
        "format": "bestaudio/best",
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "check_formats": False,
        "socket_timeout": 12,
        "retries": 2,
        "cachedir": CACHE_DIR,
        "js_runtimes": {"quickjs": {"path": QJS_BIN}},
        "extractor_args": {"youtube": ex_args},
        "logger": _NullLogger(),
    }

    temp_cookie_path = None
    try:
        if raw_cookie:
            temp_cookie_path = _write_netscape_cookie_temp(raw_cookie)
            opts["cookiefile"] = temp_cookie_path
        ydl = yt_dlp.YoutubeDL(opts)
        # Never rewrite or overwrite cookies back to disk.
        if getattr(ydl, "cookiejar", None) is not None:
            ydl.cookiejar.save = lambda *a, **kw: None
    finally:
        if temp_cookie_path and os.path.exists(temp_cookie_path):
            try:
                os.remove(temp_cookie_path)
            except Exception:
                pass

    _ydl_cache[key] = ydl
    while len(_ydl_cache) > 4:
        _ydl_cache.popitem(last=False)
    return ydl

def _has_playable_audio(info):
    if not isinstance(info, dict):
        return False
    url = (info.get("url") or "").strip()
    if not url.startswith("http"):
        return False
    protocol = (info.get("protocol") or "").lower()
    if "m3u8" in protocol:
        return False
    acodec = info.get("acodec")
    abr = info.get("abr")
    if (acodec in (None, "none")) and abr is None:
        return False
    return True

def _extract_result(info):
    stream_url = info.get("url", "").strip()
    ext = (info.get("ext") or "").lower()
    acodec = (info.get("acodec") or "").lower()
    if ext == "webm" or "opus" in acodec:
        mime_type = "audio/webm"
    else:
        mime_type = "audio/mp4"

    raw_abr = info.get("abr")
    try:
        bitrate = max(0, int(float(raw_abr))) if raw_abr is not None else 128
    except Exception:
        bitrate = 128

    raw_headers = info.get("http_headers") or {}
    headers = {str(k): str(v) for k, v in raw_headers.items() if v}
    return {
        "ok": True,
        "url": stream_url,
        "mimeType": mime_type,
        "bitrate": bitrate,
        "headers": headers,
    }

_ensure_qjs_proc()
_emit({"ready": True, "version": getattr(getattr(yt_dlp, "version", None), "__version__", "?")})

for raw_req_line in sys.stdin:
    raw_req_line = raw_req_line.strip()
    if not raw_req_line:
        continue
    try:
        req = json.loads(raw_req_line)
        target_url = (req.get("url") or "").strip()
        raw_cookie = req.get("cookie")
        if isinstance(raw_cookie, str):
            raw_cookie = raw_cookie.strip() or None
        else:
            raw_cookie = None

        if not target_url:
            _emit({"ok": False, "error": "empty url"})
            continue

        selected_info = None
        errors = []

        for mode in ("fast", "default"):
            try:
                ydl = _get_ydl(mode, raw_cookie)
                info = ydl.extract_info(target_url, download=False)
                if mode == "fast":
                    if _has_playable_audio(info):
                        selected_info = info
                        break
                    errors.append("fast: no playable audio format")
                else:
                    if isinstance(info, dict) and (info.get("url") or "").strip():
                        selected_info = info
                        break
                    errors.append("default: no playable audio format")
            except Exception as exc:
                # Keep both attempts' errors: the default client's error is often the real reason
                # (e.g. the InnerTube HTTP 400 message) and must not be overwritten by the fast one.
                errors.append(f"{mode}: {exc}")

        if selected_info is None:
            _emit({"ok": False, "error": " | ".join(errors) or "yt-dlp returned no playable stream"})
        else:
            _emit(_extract_result(selected_info))
    except Exception as outer_exc:
        _emit({"ok": False, "error": str(outer_exc)})
"""
    }
}
