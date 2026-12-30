#!/usr/bin/env bash
# Runs on the Azure VM for .github/workflows/logs.yml: builds the live log
# summary, locks it with the public key in $PUB (base64 PEM) and prints only
# the locked text. DAYS: how many days of reports.
case "$DAYS" in ''|*[!0-9]*) DAYS=7 ;; esac
C=ai-width-chat
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
scrub() { sed -E 's/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}/<email>/g; s/(\+?[0-9][0-9 -]{6,}[0-9])/<number>/g' | cut -c1-240; }
{
  echo "Live log check, $(date -u '+%Y-%m-%d %H:%M UTC'), last $DAYS day(s)"
  echo
  echo "== Container"
  docker ps -a --filter name=$C --format '{{.Status}} (started {{.RunningFor}})'
  echo "restarts after a crash: $(docker inspect -f '{{.RestartCount}}' $C)"
  echo "health: $(docker exec $C node -e "fetch('http://127.0.0.1:3030/api/health').then(r=>r.text()).then(console.log)")"
  # The store copy: weekly refresh (.github/workflows/refresh.yml). Old prices,
  # stock and photos if it's over 8 days.
  AGE=$(docker exec $C node -e "fetch('http://127.0.0.1:3030/api/health').then(r=>r.json()).then(j=>console.log(j.catalogDays ?? '?'))")
  echo "store copy: $AGE days old$( [ "${AGE:-0}" != "?" ] && [ "${AGE:-0}" -gt 8 ] 2>/dev/null && echo ' - TOO OLD: prices, stock and photos may be wrong; run Actions > Catalogue refresh')"
  echo "refresh: $(docker exec $C sh -c 'for p in /proc/[0-9]*; do grep -q "scraper/scrap[e]" $p/cmdline 2>/dev/null && { echo running; exit; }; done; echo idle') | last lines: $(docker exec $C sh -c 'tail -2 data/scrape.log 2>/dev/null' | tr '\n' ' ' | cut -c1-200)"
  docker logs $C > "$W/log" 2>&1
  echo
  echo "== Container log since the last deploy: $(wc -l < "$W/log") lines, answers planned: $(grep -c '^plan (' "$W/log")"
  echo
  echo "== Errors and warnings (same line counted)"
  grep -iE 'error|fail|warn|exception|refused|timed? ?out|denied|quota|limit|ECONN|EAI_|status (4|5)[0-9]{2}| (429|5[0-9]{2})\b' "$W/log" \
    | grep -vE '^(plan|ready answer) ' | scrub | sort | uniq -c | sort -rn | head -60
  echo
  echo "== Reports (from the data volume, so older than the deploy too)"
  docker exec -e DAYS="$DAYS" $C node --env-file-if-exists=/app/.env -e '
    const h = { authorization: "Bearer " + (process.env.REPORT_TOKEN || "") };
    const get = (p) => fetch("http://127.0.0.1:3030" + p, { headers: h }).then((r) => r.ok ? r.json() : Promise.reject(new Error(p + " " + r.status)));
    const clean = (s, n = 160) => String(s || "").replace(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, "<email>").replace(/\+?\d[\d -]{6,}\d/g, "<number>").replace(/\s+/g, " ").slice(0, n);
    const at = (t) => new Date(t).toISOString().slice(5, 16).replace("T", " ");
    const d = process.env.DAYS;
    (async () => {
      const r = await get("/api/report?days=" + d), t = r.totals || {}, v = r.voice || {};
      console.log("visitors", t.visitors, "| chatted", t.chatted, "| messages", t.messages, "| added to cart", t.carts);
      console.log("AI cost in these days $" + t.cost, "| this month $" + t.monthToDateSpend, "of $" + r.budget);
      console.log("voice turns", v.turns, "| wait after last word: median", v.medianWaitSec, "s, slowest 10%", v.p90WaitSec, "s | cut in", Math.round((v.cutInShare || 0) * 100) + "%", "| room talk ignored", v.ignored);
      console.log("voice flags", JSON.stringify(v.flags || {}), "| listening by", JSON.stringify(v.byStt || {}));
      console.log("voice wait split: hearing the end", v.medianDetectSec, "s | server to first sound", v.medianReplySec, "s | server first words by source", JSON.stringify(v.serverFirstSec || {}), "| planning step", JSON.stringify(v.planSec || null));
      console.log("\nvoice turns that went wrong:", (r.failures || []).length);
      for (const f of (r.failures || []).slice(-25)) console.log("  " + at(f.t) + " " + (f.flags || []).join(",") + " wait " + Math.round((f.waitMs || 0) / 100) / 10 + "s | asked: " + clean(f.asked, 100) + " | reply: " + clean(f.reply, 90));
      const a = await get("/api/answers?days=" + d);
      console.log("\nanswers", JSON.stringify(a.summary));
      console.log("answer problems by kind", JSON.stringify(a.problems));
      const bad = (a.items || []).filter((x) => (x.issues || []).length || x.score < 60).slice(-30);
      console.log("answers that need a look:", bad.length);
      for (const x of bad) console.log("  " + at(x.t) + " " + x.mode + " " + (x.lang || "") + " " + x.device + " score " + x.score + " [" + (x.issues || []).map((i) => i.kind || i).join(",") + "] Q: " + clean(x.q, 110) + " | A: " + clean(x.reply, 110));
      const by = {};
      for (const p of a.phone || []) { const k = p.what + " | " + p.device + " | " + clean(p.detail, 120); by[k] = (by[k] || 0) + 1; }
      console.log("\nproblems in shoppers\x27 browsers:", (a.phone || []).length);
      Object.entries(by).sort((x, y) => y[1] - x[1]).slice(0, 30).forEach(([k, n]) => console.log("  " + n + "x " + k));
      const tf = (a.items || []).filter((x) => x.tester), sm = a.summary || {};
      console.log("\n== Testers: " + ((sm.testers || []).join(", ") || "none") + " | answers " + tf.length + " | thumbs down " + (sm.testerDown || 0) + " | notes " + (sm.testerNotes || 0));
      for (const n of (a.notes || []).slice(-80)) {
        console.log("  NOTE " + at(n.t) + " " + n.tester + " " + n.mode + " " + (n.device || "") + ": " + clean(n.note, 400));
        console.log("    Q: " + clean(n.q, 300));
        console.log("    A: " + clean(n.reply, 400));
      }
      for (const x of tf.filter((x) => (x.issues || []).some((i) => i.kind === "tester_down") && !(x.issues || []).some((i) => i.kind === "tester_note")).slice(-40)) {
        console.log("  DOWN " + at(x.t) + " " + x.tester + " " + x.mode + " " + (x.lang || "") + " " + x.device + " [" + (x.issues || []).map((i) => i.kind).join(",") + "]");
        console.log("    Q: " + clean(x.q, 300));
        console.log("    A: " + clean(x.reply, 400));
      }
      const cb = await get("/api/callbacks");
      console.log("\ncall-back requests waiting:", cb.pending, "(names and numbers are on /report.html)");
    })().catch((e) => console.log("report not readable: " + e.message));
  '
} > "$W/report.txt" 2>&1
echo "$PUB" | base64 -d > "$W/pub.pem"
K=$(openssl rand -hex 32)
gzip -9 -c "$W/report.txt" | openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -pass "pass:$K" -out "$W/report.enc"
printf %s "$K" | openssl pkeyutl -encrypt -pubin -inkey "$W/pub.pem" -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -pkeyopt rsa_mgf1_md:sha256 -out "$W/key.enc"
echo "PRESTIGE-LOGS:$(base64 -w0 "$W/key.enc"):$(base64 -w0 "$W/report.enc"):END"
