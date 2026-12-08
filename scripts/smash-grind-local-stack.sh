#!/usr/bin/env bash
# Start or stop the Smash Grind notes-hub local stack from one shell.
#
# Usage:
#   ./scripts/smash-grind-local-stack.sh start    # background; logs under scripts/.smash-grind-stack/logs/
#   ./scripts/smash-grind-local-stack.sh stop
#   ./scripts/smash-grind-local-stack.sh restart  # stop then start (full cycle)
#   ./scripts/smash-grind-local-stack.sh status
#   ./scripts/smash-grind-local-stack.sh logs     # tail -f all logs (Ctrl+C stops tail only)
#   ./scripts/smash-grind-local-stack.sh run      # start + foreground log tail; Ctrl+C stops the stack
#
# Env:
#   SMASH_GRIND_WEB_PORT=5190
#   SMASH_GRIND_WEB_WAIT_SEC=30
#   SMASH_GRIND_MEDIA_PORT=5191
#   SMASH_GRIND_MEDIA_WAIT_SEC=10
#   SMASH_GRIND_DATA_DIR — local library root (default: $ROOT/data)
#   SMASH_GRIND_MEDIA_DIR — uploaded note images/videos (default: $DATA_DIR/media)
#   SMASH_GRIND_NOTES_DIR — fighter notes / lists JSON (default: $DATA_DIR/notes)
#   SMASH_GRIND_VODS_PORT=5192
#   SMASH_GRIND_VODS_WAIT_SEC=15
#   SMASH_GRIND_VODS_DIR — downloaded study VODs (default: $DATA_DIR/vods)
#   SMASH_GRIND_FRAMEDATA_PORT=5193
#   SMASH_GRIND_FRAMEDATA_WAIT_SEC=15
#   SMASH_GRIND_FRAMEDATA_DIR — Ultimate Frame Data archive (default: $DATA_DIR/framedata)
#   SMASH_GRIND_BOXX_PORT=5194
#   SMASH_GRIND_BOXX_WAIT_SEC=15
#   SMASH_GRIND_BOXX_DIR — B0XX studio JSON + UF2 builds (default: $DATA_DIR/boxx)
#   SMASH_GRIND_COACH_PORT=5195
#   SMASH_GRIND_COACH_WAIT_SEC=15
#   SMASH_GRIND_DISCORD_PORT=5196
#   SMASH_GRIND_DISCORD_WAIT_SEC=15
#   SMASH_GRIND_COACH_DIR — coach index/traces/threads (default: $DATA_DIR/coach)
#   SMASH_GRIND_WIKI_DIR — SmashWiki SSBU character JSON (default: $DATA_DIR/wiki)
#   VLLM_14B_BASE_URL / VLLM_14B_MODEL — optional; otherwise discovers scheduler :8000 / gateway :8766
#   BOXX_MACRO_ROOT — sibling boxx-macro repo (default: $ROOT/../boxx-macro)
#
# Matchup coach reuses the shared Qwen from the scheduler stack — this script never
# starts mlx_vlm. Boot order: scheduler-local-stack.sh, then this script.
#   SMASH_GRIND_SCRATCH_DIR — ffmpeg/yt-dlp temps (default: $DATA_DIR/scratch)
#   SMASH_GRIND_CACHE_DIR — yt-dlp cache (default: $DATA_DIR/cache)
#   SMASH_GRIND_COOKIES_DIR — cookies.txt exports (default: $DATA_DIR/cookies)
#   SMASH_GRIND_VOD_CONCURRENCY — max parallel VOD encodes (default 1)
#   SMASH_GRIND_FFMPEG_THREADS — ffmpeg threads per encode (default 2)
#   SMASH_GRIND_VENV / LOCAL_STACK_VENV — Python venv with fastapi/yt-dlp
#                                 (default: $ROOT/.venv; created + pip installed if missing)
#   YOUTUBE_COOKIES_FILE / TWITCH_COOKIES_FILE — optional Netscape cookies.txt
#   STARTGG_API_TOKEN / STARTGG_API_KEY — start.gg GraphQL token (home schedule rail)
#                                 loaded from $ROOT/.env, else ../norcal-smash-pr-maker/.env
#   DISCORD_BOT_TOKEN / DISCORD_GUILD_ID — when both are set, saving a fighter note
#                                 updates that fighter's Discord channel and threads
#   SMASH_GRIND_STARTGG_USER — start.gg user slug, default e81679bd
#   SMASH_GRIND_STARTGG_ALIASES — extra slugs whose sets belong to that user
#
# Runtime: Node.js + npm (Vite UI + media API) and Python (VOD downloader).
# Binds to 127.0.0.1. No Docker. ffmpeg on PATH is required for link downloads.
set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STATEDIR="$ROOT/scripts/.smash-grind-stack"

load_root_env() {
  local file="$ROOT/.env"
  [[ -f "$file" ]] || return 0
  set -a
  # shellcheck disable=SC1090
  source "$file"
  set +a
}
PIDFILE="$STATEDIR/pids"
LOGDIR="$STATEDIR/logs"
WEB_DIR="$ROOT/web"
WEB_PORT="${SMASH_GRIND_WEB_PORT:-5190}"
WEB_WAIT_SEC="${SMASH_GRIND_WEB_WAIT_SEC:-30}"
WEB_URL="http://127.0.0.1:${WEB_PORT}/"
HEALTH_MARKER="Smash Grind"
MEDIA_PORT="${SMASH_GRIND_MEDIA_PORT:-5191}"
MEDIA_WAIT_SEC="${SMASH_GRIND_MEDIA_WAIT_SEC:-10}"
DATA_DIR="${SMASH_GRIND_DATA_DIR:-$ROOT/data}"
MEDIA_DIR="${SMASH_GRIND_MEDIA_DIR:-$DATA_DIR/media}"
NOTES_DIR="${SMASH_GRIND_NOTES_DIR:-$DATA_DIR/notes}"
MEDIA_HEALTH="http://127.0.0.1:${MEDIA_PORT}/api/health"
MEDIA_SCRIPT="$ROOT/server/media.mjs"
VODS_PORT="${SMASH_GRIND_VODS_PORT:-5192}"
VODS_WAIT_SEC="${SMASH_GRIND_VODS_WAIT_SEC:-15}"
VODS_DIR="${SMASH_GRIND_VODS_DIR:-$DATA_DIR/vods}"
SCRATCH_DIR="${SMASH_GRIND_SCRATCH_DIR:-$DATA_DIR/scratch}"
CACHE_DIR="${SMASH_GRIND_CACHE_DIR:-$DATA_DIR/cache}"
COOKIES_DIR="${SMASH_GRIND_COOKIES_DIR:-$DATA_DIR/cookies}"
VODS_HEALTH="http://127.0.0.1:${VODS_PORT}/api/vods/health"
FRAMEDATA_PORT="${SMASH_GRIND_FRAMEDATA_PORT:-5193}"
FRAMEDATA_WAIT_SEC="${SMASH_GRIND_FRAMEDATA_WAIT_SEC:-15}"
FRAMEDATA_DIR="${SMASH_GRIND_FRAMEDATA_DIR:-$DATA_DIR/framedata}"
FRAMEDATA_HEALTH="http://127.0.0.1:${FRAMEDATA_PORT}/api/framedata/health"
BOXX_PORT="${SMASH_GRIND_BOXX_PORT:-5194}"
BOXX_WAIT_SEC="${SMASH_GRIND_BOXX_WAIT_SEC:-15}"
BOXX_DIR="${SMASH_GRIND_BOXX_DIR:-$DATA_DIR/boxx}"
BOXX_HEALTH="http://127.0.0.1:${BOXX_PORT}/api/boxx/health"
BOXX_MACRO_ROOT="${BOXX_MACRO_ROOT:-$ROOT/../boxx-macro}"
COACH_PORT="${SMASH_GRIND_COACH_PORT:-5195}"
COACH_WAIT_SEC="${SMASH_GRIND_COACH_WAIT_SEC:-15}"
COACH_DIR="${SMASH_GRIND_COACH_DIR:-$DATA_DIR/coach}"
COACH_HEALTH="http://127.0.0.1:${COACH_PORT}/api/coach/health"
DISCORD_PORT="${SMASH_GRIND_DISCORD_PORT:-5196}"
DISCORD_WAIT_SEC="${SMASH_GRIND_DISCORD_WAIT_SEC:-15}"
DISCORD_HEALTH="http://127.0.0.1:${DISCORD_PORT}/api/discord/health"
WIKI_DIR="${SMASH_GRIND_WIKI_DIR:-$DATA_DIR/wiki}"

# Python venv for the VOD downloader (fastapi + yt-dlp).
# Resolution: SMASH_GRIND_VENV → LOCAL_STACK_VENV → $ROOT/.venv (created if missing).
ensure_stack_venv() {
  local venv="${SMASH_GRIND_VENV:-${LOCAL_STACK_VENV:-$ROOT/.venv}}"
  if [[ ! -d "$venv" ]]; then
    echo "Creating venv: $venv"
    python3 -m venv "$venv"
  fi
  local want activate have
  want="$(cd "$venv" 2>/dev/null && pwd)" || {
    echo "error: venv not found: $venv (set SMASH_GRIND_VENV or LOCAL_STACK_VENV)" >&2
    exit 1
  }
  activate="$want/bin/activate"
  [[ -f "$activate" ]] || {
    echo "error: missing $activate" >&2
    exit 1
  }
  if [[ -n "${VIRTUAL_ENV:-}" ]]; then
    have="$(cd "$VIRTUAL_ENV" 2>/dev/null && pwd)" || have=""
    if [[ "$have" != "$want" ]]; then
      echo "Activating venv: $want"
      # shellcheck disable=SC1090
      source "$activate"
    fi
  else
    echo "Activating venv: $want"
    # shellcheck disable=SC1090
    source "$activate"
  fi
  if ! command -v uvicorn >/dev/null 2>&1; then
    echo "Installing Python VOD dependencies ..."
    python3 -m pip install -r "$ROOT/requirements.txt"
  fi
}

stop_session() {
  local name=$1
  local pid=$2
  if ! kill -0 "$pid" 2>/dev/null; then
    return 0
  fi
  echo "  SIGTERM $name (pid $pid, process group)"
  # Services start with start_new_session=True, so -$pid is the whole group
  # (uvicorn + any ffmpeg/yt-dlp children still in that session).
  kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
}

kill_session() {
  local name=$1
  local pid=$2
  if ! kill -0 "$pid" 2>/dev/null; then
    return 0
  fi
  echo "  SIGKILL $name (pid $pid, process group)"
  kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
}

reap_vod_helpers() {
  # Orphan ffmpeg leftover after a VOD API restart (own session, not in pidfile).
  local dir pid
  for dir in "$VODS_DIR" "$SCRATCH_DIR"; do
    [[ -n "$dir" ]] || continue
    while read -r pid; do
      [[ -n "$pid" ]] || continue
      if kill -0 "$pid" 2>/dev/null; then
        echo "  SIGTERM leftover encode (pid $pid)"
        kill -TERM "$pid" 2>/dev/null || true
      fi
    done < <(pgrep -f "ffmpeg.*${dir}" 2>/dev/null || true)
  done
  sleep 0.4
  for dir in "$VODS_DIR" "$SCRATCH_DIR"; do
    [[ -n "$dir" ]] || continue
    while read -r pid; do
      [[ -n "$pid" ]] || continue
      if kill -0 "$pid" 2>/dev/null; then
        echo "  SIGKILL leftover encode (pid $pid)"
        kill -KILL "$pid" 2>/dev/null || true
      fi
    done < <(pgrep -f "ffmpeg.*${dir}" 2>/dev/null || true)
  done
}

free_port() {
  local port=$1
  local pids
  pids="$(lsof -nP -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -n "$pids" ]]; then
    echo "Freeing port $port (pids: $pids)"
    # shellcheck disable=SC2086
    kill -TERM $pids 2>/dev/null || true
    sleep 0.5
    pids="$(lsof -nP -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
    if [[ -n "$pids" ]]; then
      # shellcheck disable=SC2086
      kill -KILL $pids 2>/dev/null || true
    fi
  fi
}

wait_health() {
  local url=$1
  local msg=$2
  local max_sec=$3
  local child_pid=${4:-}
  local waited=0
  local body
  echo "Waiting for web UI (timeout ${max_sec}s) ..."
  while [[ "$waited" -lt "$max_sec" ]]; do
    if [[ -n "$child_pid" ]] && ! kill -0 "$child_pid" 2>/dev/null; then
      echo "error: process (pid $child_pid) exited before web UI responded." >&2
      return 1
    fi
    body="$(curl -sf --connect-timeout 2 --max-time 5 "$url" 2>/dev/null || true)"
    if [[ -n "$body" ]] && grep -q "$HEALTH_MARKER" <<<"$body"; then
      echo "$msg"
      return 0
    fi
    sleep 1
    waited=$((waited + 1))
  done
  echo "error: timed out after ${max_sec}s waiting for web UI ($url)" >&2
  return 1
}

wait_ok() {
  local url=$1
  local label=$2
  local max_sec=$3
  local child_pid=${4:-}
  local waited=0
  echo "Waiting for $label (timeout ${max_sec}s) ..."
  while [[ "$waited" -lt "$max_sec" ]]; do
    if [[ -n "$child_pid" ]] && ! kill -0 "$child_pid" 2>/dev/null; then
      echo "error: process (pid $child_pid) exited before $label responded." >&2
      return 1
    fi
    if curl -sf --connect-timeout 2 --max-time 5 "$url" >/dev/null 2>&1; then
      echo "$label is up."
      return 0
    fi
    sleep 1
    waited=$((waited + 1))
  done
  echo "error: timed out after ${max_sec}s waiting for $label ($url)" >&2
  return 1
}

print_ready_banner() {
  echo ""
  echo "Stack started."
  echo "  Web UI:    $WEB_URL"
  echo "  Media API: http://127.0.0.1:${MEDIA_PORT}/api/health"
  echo "  VOD API:   http://127.0.0.1:${VODS_PORT}/api/vods/health"
  echo "  Framedata: http://127.0.0.1:${FRAMEDATA_PORT}/api/framedata/health"
  echo "  B0XX API:  http://127.0.0.1:${BOXX_PORT}/api/boxx/health"
  echo "  Coach API: http://127.0.0.1:${COACH_PORT}/api/coach/health"
  echo "  Discord:   http://127.0.0.1:${DISCORD_PORT}/api/discord/health"
  echo "  Library:   $DATA_DIR"
  echo "  Media dir: $MEDIA_DIR"
  echo "  Notes dir: $NOTES_DIR"
  echo "  VODs dir:  $VODS_DIR"
  echo "  Frame dir: $FRAMEDATA_DIR"
  echo "  B0XX dir:  $BOXX_DIR"
  echo "  Coach dir: $COACH_DIR"
  echo "  Logs:      $LOGDIR"
  echo "  Stop:      $0 stop"
  echo "  Restart:   $0 restart"
  if [[ -z "${SMASH_GRIND_STACK_FOREGROUND:-}" ]]; then
    echo "  Tail logs: $0 logs"
  fi
  # Soft reminder if the shared LLM is down (coach still serves retrieve).
  local coach_llm
  coach_llm="$(curl -sf --connect-timeout 1 --max-time 2 "$COACH_HEALTH" 2>/dev/null || true)"
  if [[ -n "$coach_llm" ]] && ! grep -q '"llm_ok": true' <<<"$coach_llm"; then
    echo ""
    echo "  Note: coach llm_ok is false. Start the shared model first:"
    echo "    $HOME/projects/scheduler/scripts/scheduler-local-stack.sh start"
  fi
}

cmd_status() {
  if [[ ! -f "$PIDFILE" ]]; then
    echo "No pidfile at $PIDFILE (stack not started via this script)."
    return 1
  fi
  local ok=0
  while read -r name pid; do
    [[ -z "${pid:-}" ]] && continue
    if kill -0 "$pid" 2>/dev/null; then
      echo "$name pid $pid: running"
    else
      echo "$name pid $pid: not running"
      ok=1
    fi
  done <"$PIDFILE"
  return "$ok"
}

cmd_stop() {
  if [[ -f "$PIDFILE" ]]; then
    echo "Stopping processes from $PIDFILE ..."
    local lines=()
    while IFS= read -r line || [[ -n "$line" ]]; do
      [[ -n "$line" ]] && lines+=("$line")
    done <"$PIDFILE"
    local idx
    for ((idx = ${#lines[@]} - 1; idx >= 0; idx--)); do
      read -r name pid <<<"${lines[idx]}"
      stop_session "$name" "$pid"
    done
    sleep 1
    for ((idx = ${#lines[@]} - 1; idx >= 0; idx--)); do
      read -r name pid <<<"${lines[idx]}"
      kill_session "$name" "$pid"
    done
    rm -f "$PIDFILE"
  fi
  echo "Reaping leftover VOD encodes …"
  reap_vod_helpers
  free_port "$WEB_PORT"
  free_port "$DISCORD_PORT"
  free_port "$COACH_PORT"
  free_port "$BOXX_PORT"
  free_port "$FRAMEDATA_PORT"
  free_port "$VODS_PORT"
  free_port "$MEDIA_PORT"
  echo "Stop complete."
}

cmd_start() {
  mkdir -p "$LOGDIR" "$STATEDIR" \
    "$MEDIA_DIR/images" "$MEDIA_DIR/videos" "$MEDIA_DIR/clips" "$NOTES_DIR" \
    "$VODS_DIR" "$SCRATCH_DIR/clips" "$SCRATCH_DIR/downloads" \
    "$CACHE_DIR/yt-dlp" "$COOKIES_DIR" "$FRAMEDATA_DIR" "$BOXX_DIR/builds" \
    "$COACH_DIR/threads" "$WIKI_DIR"
  touch "$LOGDIR/web.log" "$LOGDIR/media.log" "$LOGDIR/vods.log" "$LOGDIR/framedata.log" \
    "$LOGDIR/boxx.log" "$LOGDIR/coach.log" "$LOGDIR/discord.log"

  if [[ -f "$PIDFILE" ]]; then
    local any_alive=0
    while read -r name pid; do
      [[ -z "${pid:-}" ]] && continue
      if kill -0 "$pid" 2>/dev/null; then
        any_alive=1
        break
      fi
    done <"$PIDFILE"
    if [[ "$any_alive" -eq 1 ]]; then
      echo "Stack already running (see $PIDFILE). Stop first or run: $0 stop" >&2
      exit 1
    fi
  fi
  rm -f "$PIDFILE"
  reap_vod_helpers

  if ! command -v npm >/dev/null 2>&1 || ! command -v node >/dev/null 2>&1; then
    echo "error: node/npm not on PATH (install Node.js)" >&2
    exit 1
  fi
  if [[ ! -f "$MEDIA_SCRIPT" ]]; then
    echo "error: missing media server $MEDIA_SCRIPT" >&2
    exit 1
  fi
  if [[ ! -d "$WEB_DIR/node_modules" ]]; then
    echo "Installing web dependencies ..."
    (cd "$WEB_DIR" && npm install)
  fi

  free_port "$MEDIA_PORT"
  free_port "$VODS_PORT"
  free_port "$FRAMEDATA_PORT"
  free_port "$BOXX_PORT"
  free_port "$COACH_PORT"
  free_port "$DISCORD_PORT"
  free_port "$WEB_PORT"

  echo "Starting media API on port $MEDIA_PORT (log: $LOGDIR/media.log) ..."
  local media_pid
  media_pid="$(
    LOGFILE="$LOGDIR/media.log" MEDIA_SCRIPT="$MEDIA_SCRIPT" \
    SMASH_GRIND_MEDIA_PORT="$MEDIA_PORT" SMASH_GRIND_DATA_DIR="$DATA_DIR" \
    SMASH_GRIND_MEDIA_DIR="$MEDIA_DIR" SMASH_GRIND_NOTES_DIR="$NOTES_DIR" python3 - <<'PY'
import os
import subprocess

cmd = ["node", os.environ["MEDIA_SCRIPT"]]
log = open(os.environ["LOGFILE"], "a")
proc = subprocess.Popen(
    cmd,
    stdin=subprocess.DEVNULL,
    stdout=log,
    stderr=subprocess.STDOUT,
    start_new_session=True,
    env={**os.environ},
)
print(proc.pid)
PY
  )"
  echo "media $media_pid" >>"$PIDFILE"

  sleep 0.4
  if ! kill -0 "$media_pid" 2>/dev/null; then
    echo "error: media exited right after start. See $LOGDIR/media.log" >&2
    tail -n 80 "$LOGDIR/media.log" >&2 || true
    cmd_stop || true
    exit 1
  fi
  if ! wait_ok "$MEDIA_HEALTH" "media API" "$MEDIA_WAIT_SEC" "$media_pid"; then
    echo "Media log tail ($LOGDIR/media.log):" >&2
    tail -n 60 "$LOGDIR/media.log" 2>/dev/null || true
    cmd_stop || true
    exit 1
  fi

  echo "Starting VOD API on port $VODS_PORT (log: $LOGDIR/vods.log) ..."
  local vods_pid
  vods_pid="$(
    LOGFILE="$LOGDIR/vods.log" ROOT="$ROOT" VODS_PORT="$VODS_PORT" \
    SMASH_GRIND_DATA_DIR="$DATA_DIR" SMASH_GRIND_VODS_DIR="$VODS_DIR" \
    SMASH_GRIND_SCRATCH_DIR="$SCRATCH_DIR" SMASH_GRIND_CACHE_DIR="$CACHE_DIR" \
    SMASH_GRIND_COOKIES_DIR="$COOKIES_DIR" python3 - <<'PY'
import os
import subprocess

cmd = [
    "uvicorn",
    "server.vods.main:app",
    "--host",
    "127.0.0.1",
    "--port",
    os.environ["VODS_PORT"],
]
log = open(os.environ["LOGFILE"], "a")
proc = subprocess.Popen(
    cmd,
    stdin=subprocess.DEVNULL,
    stdout=log,
    stderr=subprocess.STDOUT,
    start_new_session=True,
    cwd=os.environ["ROOT"],
    env={**os.environ},
)
print(proc.pid)
PY
  )"
  echo "vods $vods_pid" >>"$PIDFILE"

  sleep 0.4
  if ! kill -0 "$vods_pid" 2>/dev/null; then
    echo "error: vods exited right after start. See $LOGDIR/vods.log" >&2
    tail -n 80 "$LOGDIR/vods.log" >&2 || true
    cmd_stop || true
    exit 1
  fi
  if ! wait_ok "$VODS_HEALTH" "VOD API" "$VODS_WAIT_SEC" "$vods_pid"; then
    echo "VOD log tail ($LOGDIR/vods.log):" >&2
    tail -n 60 "$LOGDIR/vods.log" 2>/dev/null || true
    cmd_stop || true
    exit 1
  fi

  echo "Starting frame data API on port $FRAMEDATA_PORT (log: $LOGDIR/framedata.log) ..."
  local framedata_pid
  framedata_pid="$(
    LOGFILE="$LOGDIR/framedata.log" ROOT="$ROOT" FRAMEDATA_PORT="$FRAMEDATA_PORT" \
    SMASH_GRIND_DATA_DIR="$DATA_DIR" SMASH_GRIND_FRAMEDATA_DIR="$FRAMEDATA_DIR" python3 - <<'PY'
import os
import subprocess

cmd = [
    "uvicorn",
    "server.framedata.app:app",
    "--host",
    "127.0.0.1",
    "--port",
    os.environ["FRAMEDATA_PORT"],
]
log = open(os.environ["LOGFILE"], "a")
proc = subprocess.Popen(
    cmd,
    stdin=subprocess.DEVNULL,
    stdout=log,
    stderr=subprocess.STDOUT,
    start_new_session=True,
    cwd=os.environ["ROOT"],
    env={**os.environ},
)
print(proc.pid)
PY
  )"
  echo "framedata $framedata_pid" >>"$PIDFILE"

  sleep 0.4
  if ! kill -0 "$framedata_pid" 2>/dev/null; then
    echo "error: framedata exited right after start. See $LOGDIR/framedata.log" >&2
    tail -n 80 "$LOGDIR/framedata.log" >&2 || true
    cmd_stop || true
    exit 1
  fi
  if ! wait_ok "$FRAMEDATA_HEALTH" "frame data API" "$FRAMEDATA_WAIT_SEC" "$framedata_pid"; then
    echo "Frame data log tail ($LOGDIR/framedata.log):" >&2
    tail -n 60 "$LOGDIR/framedata.log" 2>/dev/null || true
    cmd_stop || true
    exit 1
  fi

  echo "Starting B0XX studio API on port $BOXX_PORT (log: $LOGDIR/boxx.log) ..."
  local boxx_pid
  boxx_pid="$(
    LOGFILE="$LOGDIR/boxx.log" ROOT="$ROOT" BOXX_PORT="$BOXX_PORT" \
    SMASH_GRIND_DATA_DIR="$DATA_DIR" SMASH_GRIND_BOXX_DIR="$BOXX_DIR" \
    BOXX_MACRO_ROOT="$BOXX_MACRO_ROOT" python3 - <<'PY'
import os
import subprocess

cmd = [
    "uvicorn",
    "server.boxx.app:app",
    "--host",
    "127.0.0.1",
    "--port",
    os.environ["BOXX_PORT"],
]
log = open(os.environ["LOGFILE"], "a")
proc = subprocess.Popen(
    cmd,
    stdin=subprocess.DEVNULL,
    stdout=log,
    stderr=subprocess.STDOUT,
    start_new_session=True,
    cwd=os.environ["ROOT"],
    env={**os.environ},
)
print(proc.pid)
PY
  )"
  echo "boxx $boxx_pid" >>"$PIDFILE"

  sleep 0.4
  if ! kill -0 "$boxx_pid" 2>/dev/null; then
    echo "error: boxx exited right after start. See $LOGDIR/boxx.log" >&2
    tail -n 80 "$LOGDIR/boxx.log" >&2 || true
    cmd_stop || true
    exit 1
  fi
  if ! wait_ok "$BOXX_HEALTH" "B0XX studio API" "$BOXX_WAIT_SEC" "$boxx_pid"; then
    echo "B0XX log tail ($LOGDIR/boxx.log):" >&2
    tail -n 60 "$LOGDIR/boxx.log" 2>/dev/null || true
    cmd_stop || true
    exit 1
  fi

  echo "Starting coach API on port $COACH_PORT (log: $LOGDIR/coach.log) ..."
  local coach_pid
  coach_pid="$(
    LOGFILE="$LOGDIR/coach.log" ROOT="$ROOT" COACH_PORT="$COACH_PORT" \
    SMASH_GRIND_DATA_DIR="$DATA_DIR" SMASH_GRIND_COACH_DIR="$COACH_DIR" \
    SMASH_GRIND_NOTES_DIR="$NOTES_DIR" SMASH_GRIND_FRAMEDATA_DIR="$FRAMEDATA_DIR" python3 - <<'PY'
import os
import subprocess

cmd = [
    "uvicorn",
    "server.coach.app:app",
    "--host",
    "127.0.0.1",
    "--port",
    os.environ["COACH_PORT"],
]
log = open(os.environ["LOGFILE"], "a")
proc = subprocess.Popen(
    cmd,
    stdin=subprocess.DEVNULL,
    stdout=log,
    stderr=subprocess.STDOUT,
    start_new_session=True,
    cwd=os.environ["ROOT"],
    env={**os.environ},
)
print(proc.pid)
PY
  )"
  echo "coach $coach_pid" >>"$PIDFILE"

  sleep 0.4
  if ! kill -0 "$coach_pid" 2>/dev/null; then
    echo "error: coach exited right after start. See $LOGDIR/coach.log" >&2
    tail -n 80 "$LOGDIR/coach.log" >&2 || true
    cmd_stop || true
    exit 1
  fi
  if ! wait_ok "$COACH_HEALTH" "coach API" "$COACH_WAIT_SEC" "$coach_pid"; then
    echo "Coach log tail ($LOGDIR/coach.log):" >&2
    tail -n 60 "$LOGDIR/coach.log" 2>/dev/null || true
    cmd_stop || true
    exit 1
  fi

  echo "Starting Discord sync on port $DISCORD_PORT (log: $LOGDIR/discord.log) ..."
  local discord_pid
  discord_pid="$(
    LOGFILE="$LOGDIR/discord.log" ROOT="$ROOT" DISCORD_PORT="$DISCORD_PORT" \
    SMASH_GRIND_DATA_DIR="$DATA_DIR" SMASH_GRIND_NOTES_DIR="$NOTES_DIR" \
    SMASH_GRIND_MEDIA_DIR="$MEDIA_DIR" python3 - <<'PY'
import os
import subprocess

cmd = [
    "uvicorn",
    "server.discordsync:app",
    "--host",
    "127.0.0.1",
    "--port",
    os.environ["DISCORD_PORT"],
]
log = open(os.environ["LOGFILE"], "a")
proc = subprocess.Popen(
    cmd,
    stdin=subprocess.DEVNULL,
    stdout=log,
    stderr=subprocess.STDOUT,
    start_new_session=True,
    cwd=os.environ["ROOT"],
    env={**os.environ},
)
print(proc.pid)
PY
  )"
  echo "discord $discord_pid" >>"$PIDFILE"

  sleep 0.4
  if ! kill -0 "$discord_pid" 2>/dev/null; then
    echo "error: discord sync exited right after start. See $LOGDIR/discord.log" >&2
    tail -n 80 "$LOGDIR/discord.log" >&2 || true
    cmd_stop || true
    exit 1
  fi
  if ! wait_ok "$DISCORD_HEALTH" "Discord sync" "$DISCORD_WAIT_SEC" "$discord_pid"; then
    echo "Discord log tail ($LOGDIR/discord.log):" >&2
    tail -n 60 "$LOGDIR/discord.log" 2>/dev/null || true
    cmd_stop || true
    exit 1
  fi

  echo "Starting web UI on port $WEB_PORT (log: $LOGDIR/web.log) ..."
  # New session so Vite survives the launching shell (agent/CI process-group cleanup).
  local web_pid
  web_pid="$(
    LOGFILE="$LOGDIR/web.log" WEB_DIR="$WEB_DIR" WEB_PORT="$WEB_PORT" \
    SMASH_GRIND_MEDIA_PORT="$MEDIA_PORT" SMASH_GRIND_VODS_PORT="$VODS_PORT" \
    SMASH_GRIND_FRAMEDATA_PORT="$FRAMEDATA_PORT" SMASH_GRIND_BOXX_PORT="$BOXX_PORT" \
    SMASH_GRIND_COACH_PORT="$COACH_PORT" python3 - <<'PY'
import os
import subprocess

cmd = ["npm", "run", "dev", "--", "--host", "127.0.0.1", "--port", os.environ["WEB_PORT"]]
log = open(os.environ["LOGFILE"], "a")
proc = subprocess.Popen(
    cmd,
    stdin=subprocess.DEVNULL,
    stdout=log,
    stderr=subprocess.STDOUT,
    start_new_session=True,
    cwd=os.environ["WEB_DIR"],
    env={**os.environ},
)
print(proc.pid)
PY
  )"
  echo "web $web_pid" >>"$PIDFILE"

  sleep 1
  if ! kill -0 "$web_pid" 2>/dev/null; then
    echo "error: web exited right after start. See $LOGDIR/web.log" >&2
    tail -n 80 "$LOGDIR/web.log" >&2 || true
    cmd_stop || true
    exit 1
  fi

  if ! wait_health "$WEB_URL" "Web UI is up — $WEB_URL is browsable now." "$WEB_WAIT_SEC" "$web_pid"; then
    echo "Web log tail ($LOGDIR/web.log):" >&2
    tail -n 60 "$LOGDIR/web.log" 2>/dev/null || true
    cmd_stop || true
    exit 1
  fi

  print_ready_banner
}

cmd_restart() {
  echo "Restarting stack (stop then start) ..."
  cmd_stop || true
  cmd_start
}

cmd_logs() {
  if [[ ! -d "$LOGDIR" ]]; then
    echo "No log dir yet ($LOGDIR). Run $0 start first." >&2
    exit 1
  fi
  mkdir -p "$LOGDIR"
  touch "$LOGDIR/web.log" "$LOGDIR/media.log" "$LOGDIR/vods.log" "$LOGDIR/framedata.log" \
    "$LOGDIR/boxx.log" "$LOGDIR/coach.log" "$LOGDIR/discord.log"
  echo "Tailing logs (Ctrl+C stops tail only). Logs: $LOGDIR"
  tail -n 50 -f "$LOGDIR/web.log" "$LOGDIR/media.log" "$LOGDIR/vods.log" \
    "$LOGDIR/framedata.log" "$LOGDIR/boxx.log" "$LOGDIR/coach.log" "$LOGDIR/discord.log"
}

cleanup_run() {
  cmd_stop || true
}

cmd_run() {
  trap cleanup_run INT TERM EXIT
  SMASH_GRIND_STACK_FOREGROUND=1 cmd_start
  echo "Tailing logs (Ctrl+C stops the stack). Logs: $LOGDIR"
  tail -n 0 -f "$LOGDIR/web.log" "$LOGDIR/media.log" "$LOGDIR/vods.log" \
    "$LOGDIR/framedata.log" "$LOGDIR/boxx.log" "$LOGDIR/coach.log" "$LOGDIR/discord.log"
}

usage() {
  sed -n '2,36p' "$0" | sed 's/^# *//'
  exit 1
}

main() {
  local cmd="${1:-}"
  case "$cmd" in
    start | restart | run)
      load_root_env
      ensure_stack_venv
      ;;
  esac
  case "$cmd" in
    start) cmd_start ;;
    stop) cmd_stop ;;
    restart) cmd_restart ;;
    status) cmd_status ;;
    logs) cmd_logs ;;
    run) cmd_run ;;
    *) usage ;;
  esac
}

main "$@"
