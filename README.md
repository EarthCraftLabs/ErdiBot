# ErdiBot

Discord-Bot von **EarthCraft** ([earthcraft.live](https://earthcraft.live)). Neu aufgesetzt im November 2026; Ticket- und Support-System stammen aus dem [Triallab-Bot](https://github.com/Triallab-official/triallab-discord-bot) und sind auf EarthCraft angepasst.

Code, Kommentare und Bezeichner sind deutsch – beim Bearbeiten dabei bleiben.

## Funktionen

| Funktion | Wo | Datei |
|---|---|---|
| **Live-Spielerzahl** von `mc.earthcraft.live` im Kanalnamen (alle 5 min) und im Bot-Status (jede Minute) | 🌐┃Spieler: | `src/status/` |
| **Ticket-System**: Panel mit Support / Feature-Idee / Bug, private Kanäle, Übernehmen, Schließen mit Grund, Zuweisen, Transkript, Bewertung per DM | 📂┃Tickets | `src/tickets/` |
| **Spielerinfo** im Ticket (nur fürs Team): Anmeldung Episode 3, Whitelist, Bewerbungen, Team-Rang – von der Website | Ticket-Button 🔎 | `src/tickets/spielerinfo.ts` |
| **Voice-Support**: Warteraum pingt das Team, Übernehmen/Übergeben/Beenden, danach nach 🛑┃Support Beendet, Transkript und Bewertung | 🔹┃Warteraum | `src/support/` |
| **Infokarte** mit allen Links | ℹ️┃Infos | `src/infos/karte.ts` |
| **Benachrichtigungs-Rollen** (Alle News, Changelogs, Golden Gaming News) | 🔔┃Rollen | `src/roles/notify.ts` |
| **Member-Rolle** nach dem Regel-Popup von Discord (ohne DM) | – | `src/members/regeln.ts` |
| **Eigene Talks**: „➕┃Talk erstellen“ betreten → eigener Sprachkanal mit `/vcname`, `/vclock`, `/vcpassword`, `/vcjoin`, `/vcowner`, `/vckick` | 🌎 Spieler Bereich | `src/voice/` |
| **Audit-Log**: Beitritte, Austritte, gelöschte Nachrichten, Bans | 🗒️┃DC-Logs | `src/utils/logger.ts` |
| **Website-Anbindung**: Rollen-Sync, Anmelde-Rolle, Whitelist, Besprechungs-Anwesenheit, Transkripte | – | `src/website/` |
| **Statistik**: `/rating stats [user]` | – | `src/commands/rating.ts` |

Alle IDs (Kanäle, Rollen, Kategorien) und Links stehen in **`src/config.ts`**. Jeder Wert lässt sich per gleichnamiger Variable in der `.env` überschreiben.

## Befehle

| Befehl | Wer | Wirkung |
|---|---|---|
| `/info [aufraeumen]` | Admin | Infokarte bearbeiten (oder Kanal leeren und neu posten) |
| `/rollen` | Admin | Rollen-Nachricht neu aufbauen (gleiche Nachricht) |
| `/ticket setup [aufraeumen]` | Team | Ticket-Panel bearbeiten bzw. neu posten |
| `/ticket closerequest` | Team | Ersteller fragen, ob geschlossen werden darf |
| `/ticket assign <user>` | Team | Ticket weitergeben |
| `/rating stats [user]` | Team | Bewertungen und Top-Supporter |
| `/vcname`, `/vclock`, `/vcowner`, `/vcpassword`, `/vckick` | Owner eines eigenen Talks | Talk verwalten (`/vcpassword aus` entfernt das Passwort) |
| `/vcjoin <passwort>` | alle | Talk mit Passwort betreten |

Team = Rolle „[ EARTHCRAFT ] TEAM“, Admin = Rolle „Admin“ oder Discord-Recht *Administrator*/*Server verwalten*. Die Befehle werden beim Start für den Server registriert.

## Website-Anbindung

Der Bot ruft die Website unter `WEBSITE_INTERNAL_URL` (Standard `http://localhost:3000`) auf, immer mit dem Header `x-bot-secret` = `BOT_API_SECRET` (muss in beiden `.env` gleich sein).

| Zweck | Wann | Route |
|---|---|---|
| Team-Ränge abgleichen | alle 5 min | `GET /api/discord-bot/rank-roles`, `POST /api/discord-bot/role-sync` |
| Anmelde-Rolle nachtragen | alle 15 min | `GET /api/discord-bot/registration-roles` |
| Whitelist nachtragen | alle 10 min | `POST /api/discord-bot/whitelist-pending` |
| Besprechungs-Anwesenheit | Teamtalk I betreten/verlassen | `POST /api/discord-bot/meetings/attendance` |
| Ticket-Transkript speichern | beim Schließen | `POST /api/discord-bot/tickets` |
| Bewertung nachtragen | nach der Bewertung | `POST /api/discord-bot/tickets/rating` |
| Spielerinfo | Button im Ticket | `GET /api/discord-bot/spielerinfo` |

Der Rollen-Sync meldet nur, wenn die Mitgliederliste vollständig ist und mindestens eine verknüpfte Rolle existiert – die Website entzieht jedem den Teamhub-Zugriff, der nicht in der Liste steht.

## Betrieb

```bash
cp .env.example .env         # Token und BOT_API_SECRET eintragen
export PATH=/opt/node-22/bin:$PATH
npm ci
npm run typecheck
pm2 start ecosystem.config.js && pm2 save
```

- Läuft mit **Node 22** aus `/opt/node-22` (systemweit ist Node 18, daran hängt die Website), TypeScript direkt über `tsx`, kein Build.
- Aktualisieren: `./deploy.sh` (pull, `npm ci`, Typprüfung, PM2-Reload).
- Logs: `logs/out.log`, `logs/error.log`. Datenbank: `data/erdibot.db` (SQLite).
- `npm run einrichten` bearbeitet Infokarte, Ticket-Panel und Rollen-Nachricht; `npm run einrichten -- --neu` leert Infos- und Ticket-Kanal vorher. Läuft nur über REST und stört den laufenden Bot nicht.
- **Wartemusik** im Support-Warteraum: `assets/waiting-music.mp3` (Team online) und `assets/waiting-music-offline.mp3`. Fehlen die Dateien, bleibt der Bot dem Warteraum fern.
- Eigene Talks überleben einen Neustart (der Bot übernimmt sie wieder), Passwörter und Sperren nicht.
