#!/usr/bin/env bash
# Start Smash Grind after checking the shared scheduler LLM is up.
#
# Usage:
#   ./scripts/smash-grind-with-llm.sh          # check :8000 / gateway, then restart Smash Grind
#   ./scripts/smash-grind-with-llm.sh start
#   ./scripts/smash-grind-with-llm.sh restart
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STACK="$ROOT/scripts/smash-grind-local-stack.sh"
SCHEDULER="${HOME}/projects/scheduler/scripts/scheduler-local-stack.sh"
CMD="${1:-restart}"

llm_ok=0
if curl -sf --connect-timeout 2 --max-time 3 "http://127.0.0.1:8766/health" 2>/dev/null | grep -q '"vllm_ok": true'; then
  llm_ok=1
elif curl -sf --connect-timeout 2 --max-time 3 "http://127.0.0.1:${SCHEDULER_VLLM_PORT:-8000}/v1/models" >/dev/null 2>&1; then
  llm_ok=1
fi

if [[ "$llm_ok" -ne 1 ]]; then
  echo "Shared Qwen does not look up yet."
  echo "  Start it: $SCHEDULER start"
  echo "  Then re-run: $0 $CMD"
  echo "Continuing to start Smash Grind anyway (retrieve works; ask needs the model) ..."
fi

exec "$STACK" "$CMD"
