# Going live

About an hour for someone who has set up a Linux server before. Everything the assistant needs runs on one small server in Mumbai.

## 1. Accounts and keys

| What | Where | Note |
|---|---|---|
| Anthropic API key | console.anthropic.com → API keys | Under **Limits**, set a monthly spend limit of **$600**. That is the hard cap; the bill can't go past it. |
| Google Cloud TTS key | console.cloud.google.com → enable "Cloud Text-to-Speech API" → Credentials → API key | Restrict the key to that one API. Only used for iPhone and Safari. |
| Server | AWS Lightsail, Mumbai (ap-south-1), Ubuntu, 2 GB plan (about $20 a month) | Open ports 80 and 443. |
| Web address | DNS: `chat.ttkprestige.com` → the server's IP | Any name works. |

## 2. Install on the server

```bash
sudo apt update && sudo apt install -y nginx certbot python3-certbot-nginx
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo bash - && sudo apt install -y nodejs
sudo useradd -m prestige
sudo mkdir -p /opt/prestige-chat && sudo chown prestige /opt/prestige-chat
```

Copy this project folder to `/opt/prestige-chat` (without `node_modules`), then:

```bash
cd /opt/prestige-chat
sudo -u prestige npm ci --omit=dev
sudo -u prestige cp .env.example .env
sudo -u prestige nano .env
```

In `.env`, set `REPORT_TOKEN` (a long password) and `ALLOWED_ORIGINS=https://shop.ttkprestige.com`. Everything else (keys, Live mode, budgets) can be set later on `https://chat.ttkprestige.com/admin.html` with that password.

## 3. Start it and add HTTPS

```bash
sudo cp deploy/prestige-chat.service /etc/systemd/system/
sudo systemctl enable --now prestige-chat
sudo cp deploy/nginx.conf /etc/nginx/sites-available/prestige-chat
sudo ln -s /etc/nginx/sites-available/prestige-chat /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d chat.ttkprestige.com
```

Check that `https://chat.ttkprestige.com/api/health` shows `"ok":true` and about 1,725 pages.

## 4. Weekly refresh

**Docker on the Azure VM (the live site):** GitHub Actions → **Catalogue refresh** does it: every Sunday 1 am India time, after a Deploy when the store copy is 6+ days old, or by hand (Run workflow). It starts `scraper/scrape.js --fresh --delay 10` and `scraper/clean.js` inside the `ai-width-chat` container (about 5 hours; a deploy that stops it is followed by a run that carries on from where it stopped). `/api/health` shows `catalogDays` (how old the store copy is), and the hourly Live log check says "TOO OLD" past 8 days. Until 30 Dec the container never re-read the store: its copy was from 5 Nov, and the store had renamed most photos, so cards showed the store's grey placeholder.

**Old systemd setup only:**

Once a week the whole website is read again at the store's 10-second crawl delay: new products, prices, discounts and stock. That takes about 5 hours, so it runs from 1 am to 6 am India time on Sunday. New products are listed in `data/new-products.json` and in `data/scrape.log`, and the assistant calls them new for 45 days. Server time is UTC, so add this line with `sudo -u prestige crontab -e`:

```
30 19 * * 6 /opt/prestige-chat/deploy/refresh.sh
```

## Speech to text on the Azure VM (Whisper)

Without Whisper the live site hears customers through the browser's own recogniser, set to Indian English: English, Hindi and Hinglish work, but spoken Tamil, Malayalam, Telugu, Bengali, Gujarati, Kannada and Marathi come out wrong. Whisper detects the language itself. It's free and runs on the VM.

**One click:** GitHub → Actions → **Whisper setup** → Run workflow. It does steps 1-4 below over the deploy's SSH access, and switches Whisper on only if 11 s of speech takes 6 s or less on the VM (otherwise it stays installed but off). By hand:

1. Copy `deploy/whisper-setup.sh` to the VM and run it:
   ```bash
   sudo bash whisper-setup.sh
   ```
   It builds whisper.cpp, downloads the large-v3-turbo model (about 550 MB), prints how long 11 s of speech takes on this VM, and starts the `whisper` service on the Docker bridge address (not reachable from the internet).
2. Check the time it printed. About 1.5 s is what a Mac M4 does. The widget waits up to 2.5 s on a computer (then uses the browser's words) and 6 s on a phone. If it's much slower, run it again with `sudo MODEL=small bash whisper-setup.sh` (faster, less accurate for Tamil and Malayalam) or use a VM with more processors.
3. Add this line to `/opt/ai-width/app.env`:
   ```
   WHISPER_URL=http://host.docker.internal:8178
   ```
4. Restart the chat container:
   ```bash
   cd /opt/ai-width && docker compose -f docker-compose.prod.yml up -d --force-recreate chat
   ```
5. `https://<your domain>/api/health` should now show `"stt":"whisper"`.

`systemctl status whisper` and `journalctl -u whisper -n 50` show how it's doing. To turn it off, remove the line from `app.env` and restart the container; the widget goes back to the browser's recogniser.

## 5. Put it on the shop

Ask the Magento team to add this one line before `</body>` in the theme. In the Magento admin, that's Content → Design → Configuration → HTML Head → Scripts and Style Sheets.

```html
<script src="https://chat.ttkprestige.com/widget.js" data-server="https://chat.ttkprestige.com" defer></script>
```

## 6. During the pilot

Open `https://chat.ttkprestige.com/report.html` and enter the `REPORT_TOKEN` password. It shows:
- visitors, chat opens and chats per day
- the real chat share, next to the 2% the plan assumed
- cost per chat and the Haiku share
- a monthly forecast built from our own numbers

The server stops spending money on its own. Once Sonnet has used $500 in a month, Haiku answers until the 1st. At $600 in total, the chat pauses and gives the customer-care number. Both amounts can be changed on the settings page.
