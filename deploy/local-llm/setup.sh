#!/usr/bin/env bash
# Set up the local answering model on a machine (LOCAL-LLM.md). Free: the
# model runs on that machine, no API key.
#
#   bash deploy/local-llm/setup.sh                      # this Mac, qwen3.5:9b
#   sudo MODEL=qwen3.5:32b bash deploy/local-llm/setup.sh   # a Linux GPU VM, a bigger model
#
# It installs Ollama if missing, downloads MODEL, makes "prestige-local" from
# it with the context window our prompts need (Modelfile), and runs the
# readiness check. On Linux it serves on the Docker bridge address only
# (172.17.0.1:11434): the chat container reaches it, the internet can't.
# Then set in app.env (or /admin.html -> Mode -> Local model):
#   MODE=local
#   LOCAL_LLM_URL=http://host.docker.internal:11434/v1
#   LOCAL_LLM_MODEL=prestige-local
set -euo pipefail

MODEL="${MODEL:-qwen3.5:9b}"
NAME="${NAME:-prestige-local}"
HERE="$(cd "$(dirname "$0")" && pwd)"

if ! command -v ollama >/dev/null; then
  if [ "$(uname)" = "Darwin" ]; then
    echo "Install Ollama first: brew install ollama (or https://ollama.com/download), then run this again."; exit 1
  fi
  echo "== Installing Ollama"
  curl -fsSL https://ollama.com/install.sh | sh
fi

if [ "$(uname)" = "Linux" ]; then
  BIND="$(ip -4 addr show docker0 2>/dev/null | awk '/inet /{split($2,a,"/");print a[1]}')"
  BIND="${BIND:-172.17.0.1}"
  mkdir -p /etc/systemd/system/ollama.service.d
  cat > /etc/systemd/system/ollama.service.d/prestige.conf <<EOF
[Service]
Environment="OLLAMA_HOST=$BIND:11434"
Environment="OLLAMA_KEEP_ALIVE=24h"
EOF
  systemctl daemon-reload
  systemctl enable --now ollama
  systemctl restart ollama
  export OLLAMA_HOST="$BIND:11434"
  URL="http://$BIND:11434/v1"
  sleep 3
  echo "== Ollama serves on $BIND:11434 (Docker bridge only)"
  command -v nvidia-smi >/dev/null && nvidia-smi --query-gpu=name,memory.total --format=csv,noheader | sed 's/^/== GPU: /' || echo "== No NVIDIA GPU found: answers will be slow"
else
  pgrep -x ollama >/dev/null || (ollama serve >/dev/null 2>&1 &) ; sleep 2
  URL="http://127.0.0.1:11434/v1"
fi

echo "== Downloading $MODEL"
ollama pull "$MODEL"

TMP="$(mktemp)"
sed "s|^FROM .*|FROM $MODEL|" "$HERE/Modelfile" > "$TMP"
ollama create "$NAME" -f "$TMP"
rm -f "$TMP"
echo "== Made $NAME from $MODEL"

echo "== Readiness check"
# Only this model in GPU memory: two loaded at once can run out of memory.
ollama ps 2>/dev/null | awk 'NR>1{print $1}' | while read -r m; do [ "$m" = "$NAME:latest" ] || ollama stop "$m" >/dev/null 2>&1 || true; done
if command -v node >/dev/null && [ -f "$HERE/../../server/local-llm.js" ]; then
  LOCAL_LLM_URL="$URL" LOCAL_LLM_MODEL="$NAME" node "$HERE/check.mjs"
else
  curl -s "$URL/chat/completions" -H 'content-type: application/json' \
    -d "{\"model\":\"$NAME\",\"messages\":[{\"role\":\"user\",\"content\":\"Reply with the single word: ready\"}],\"max_tokens\":10}" | head -c 400; echo
fi

cat <<EOF

Done. Point the chat at it (app.env or /admin.html -> Mode -> Local model):
  MODE=local
  LOCAL_LLM_URL=$( [ "$(uname)" = "Linux" ] && echo "http://host.docker.internal:11434/v1" || echo "$URL")
  LOCAL_LLM_MODEL=$NAME
Then run the exam: npm run model-exam   (LOCAL-LLM.md)
EOF
