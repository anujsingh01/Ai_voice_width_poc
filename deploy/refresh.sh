#!/bin/sh
# Weekly refresh: re-reads the whole website at the store's own 10-second crawl
# delay (about 5 hours, so run it at night): new products, prices, discounts and
# stock. Then it rebuilds the catalogue, noting products new since last week
# (data/new-products.json). The running server picks up the new catalogue by
# itself. Then it rewrites the ready answers whose prices or stock changed.
set -e
cd "$(dirname "$0")/.."
node scraper/scrape.js --fresh --delay 10 >> data/scrape.log 2>&1
node scraper/clean.js >> data/scrape.log 2>&1
sleep 10 # the server re-reads the catalogue every 5 seconds
node server/warm.js >> data/scrape.log 2>&1
