#!/usr/bin/env bash
# Whisper speech-to-text on the Azure VM, for the chat container. Free: it
# runs whisper.cpp on the VM's own processor, no API key.
#
#   sudo bash whisper-setup.sh            # large-v3-turbo (best for Tamil, Malayalam...)
#   sudo MODEL=small bash whisper-setup.sh  # smaller and faster, less accurate
#
# It builds whisper.cpp, downloads the model, times it on this VM, and runs it
# as the "whisper" service on the Docker bridge address (172.17.0.1:8178), which
# the chat container can reach and the internet can't. Then add
#   WHISPER_URL=http://host.docker.internal:8178
# to /opt/ai-width/app.env and restart the chat container (see deploy/DEPLOY.md).
set -euo pipefail

MODEL="${MODEL:-large-v3-turbo-q5_0}"
DIR=/opt/whisper
THREADS="$(nproc)"
# Docker's bridge address on this VM (normally 172.17.0.1).
BIND="$(ip -4 addr show docker0 2>/dev/null | awk '/inet /{split($2,a,"/");print a[1]}')"
BIND="${BIND:-172.17.0.1}"
# The store's own words, so "Svachh" isn't written "swatch". Same as server/stt.js.
PROMPT="Prestige, TTK Prestige, pressure cooker, Svachh, Nakshatra, Popular Plus, Deluxe Alpha, kadai, tawa, dosa tawa, mixer grinder, induction cooktop, gas stove, chimney, OTG, air fryer, litre, rupees."

echo "== This VM: $THREADS processors, $(free -g | awk '/Mem:/{print $2}') GB memory"

apt-get update -qq
apt-get install -y -qq build-essential cmake git curl >/dev/null

mkdir -p "$DIR"
if [ ! -d "$DIR/src" ]; then git clone --depth 1 https://github.com/ggml-org/whisper.cpp "$DIR/src"; fi
cmake -S "$DIR/src" -B "$DIR/src/build" -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build "$DIR/src/build" -j "$THREADS" --config Release --target whisper-server whisper-cli >/dev/null
echo "== Built whisper.cpp"

if [ ! -f "$DIR/ggml-$MODEL.bin" ]; then
  curl -L --fail -o "$DIR/ggml-$MODEL.bin" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin"
fi
echo "== Model: $DIR/ggml-$MODEL.bin"

# How long one sentence takes here: the sample is 11 s of speech. On a Mac M4
# it takes about 1.5 s; the widget waits up to 2.5 s on a computer and 6 s on
# a phone. Much slower than that: try MODEL=small, or a VM with more processors.
echo "== Speed test (11 s of speech):"
start=$(date +%s.%N)
"$DIR/src/build/bin/whisper-cli" -m "$DIR/ggml-$MODEL.bin" -f "$DIR/src/samples/jfk.wav" -l auto -nt -t "$THREADS" -ac 768 2>/dev/null
end=$(date +%s.%N)
SECS="$(awk "BEGIN{printf \"%.1f\", $end - $start}")"
echo "== Took $SECS s"
# For the one-click setup (.github/workflows/whisper.yml): how fast, and where.
echo "$SECS" > "$DIR/speed.txt"
echo "$BIND" > "$DIR/bind.txt"

cat > /etc/systemd/system/whisper.service <<EOF
[Unit]
Description=Whisper speech-to-text for the Prestige chat
After=docker.service network-online.target
Wants=docker.service

[Service]
ExecStart=$DIR/src/build/bin/whisper-server -m $DIR/ggml-$MODEL.bin -l auto --host $BIND --port 8178 -nt -sns -t $THREADS -ac 768 --prompt "$PROMPT"
Restart=always
RestartSec=3
User=nobody

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now whisper
sleep 3
systemctl is-active --quiet whisper && echo "== Whisper is running on http://$BIND:8178" || { journalctl -u whisper -n 20 --no-pager; exit 1; }
