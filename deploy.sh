#!/usr/bin/env bash
# Aktualisiert den ErdiBot: Code holen, Abhängigkeiten, Typprüfung, PM2 neu laden.
set -euo pipefail
cd "$(dirname "$0")"
export PATH=/opt/node-22/bin:$PATH

git pull --ff-only
npm ci --no-audit --no-fund
npm run typecheck
pm2 startOrReload ecosystem.config.js --update-env
pm2 save
echo "✅ ErdiBot aktualisiert"
