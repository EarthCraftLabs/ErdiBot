const path = require('path');

/**
 * PM2-Konfiguration für den ErdiBot.
 *
 * Läuft mit dem eigenen Node 22 aus /opt/node-22 (systemweit ist Node 18 installiert,
 * daran hängt die Website). TypeScript wird über tsx direkt ausgeführt, es gibt keinen Build.
 *
 * Aktualisieren:  ./deploy.sh
 */
module.exports = {
  apps: [
    {
      name: 'erdibot',
      script: 'src/index.ts',
      interpreter: '/opt/node-22/bin/node',
      interpreter_args: '--import tsx',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_restarts: 10,
      restart_delay: 5000,
      kill_timeout: 8000,
      watch: false,
      max_memory_restart: '500M',
      out_file: path.join(__dirname, 'logs', 'out.log'),
      error_file: path.join(__dirname, 'logs', 'error.log'),
      merge_logs: true,
      time: true,
      env: { NODE_ENV: 'production' }
    }
  ]
};
