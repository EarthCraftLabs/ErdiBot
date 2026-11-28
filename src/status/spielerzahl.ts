import { ActivityType, Client } from 'discord.js';
import { KANAELE, MINECRAFT } from '../config';
import { pingMinecraft, ServerStatus } from './minecraft';

/**
 * Live-Spielerzahl von mc.earthcraft.live:
 *  - im Namen des Sprachkanals 🌐┃Spieler: (höchstens alle 5 Minuten – Discord erlaubt nur
 *    zwei Umbenennungen pro 10 Minuten, sonst hängt discord.js die Anfrage bis zu 10 Minuten auf),
 *  - im Bot-Status (jede Minute, dafür gibt es kein so enges Limit).
 *
 * Ein einzelner verlorener Ping zählt nicht als „offline“: erst zwei Fehlschläge hintereinander.
 */

let letzterStatus: ServerStatus | null = null;
let fehlschlaege = 0;
let letzteUmbenennung = 0;
let umbenennungLaeuft = false;

function spielerText(n: number): string {
  return n === 1 ? '1 Spieler' : `${n} Spielern`;
}

function kanalName(status: ServerStatus | null): string {
  if (!status) return MINECRAFT.kanalOffline;
  return MINECRAFT.kanalOnline.replace('{online}', String(status.online)).replace('{max}', String(status.max));
}

function setzePresence(client: Client, status: ServerStatus | null) {
  if (!client.user) return;
  if (!status) {
    client.user.setPresence({
      status: 'idle',
      activities: [{ type: ActivityType.Custom, name: 'Server offline', state: '🔧 Server offline · earthcraft.live' }]
    });
    return;
  }
  client.user.setPresence({
    status: 'online',
    activities: [
      {
        type: ActivityType.Playing,
        name: status.online > 0 ? `mit ${spielerText(status.online)} auf ${MINECRAFT.host}` : `auf ${MINECRAFT.host}`
      }
    ]
  });
}

async function kanalAktualisieren(client: Client, status: ServerStatus | null, erzwingen = false) {
  if (!KANAELE.spielerzahl || umbenennungLaeuft) return;
  if (!erzwingen && Date.now() - letzteUmbenennung < MINECRAFT.kanalIntervallMs) return;

  try {
    const kanal = await client.channels.fetch(KANAELE.spielerzahl);
    if (!kanal || !('setName' in kanal)) return;
    const name = kanalName(status);
    if ((kanal as any).name === name) return;

    umbenennungLaeuft = true;
    letzteUmbenennung = Date.now();
    await (kanal as any).setName(name, 'Live-Spielerzahl');
  } catch (error) {
    console.error('❌ Spielerzahl-Kanal umbenennen:', error);
  } finally {
    umbenennungLaeuft = false;
  }
}

async function tick(client: Client) {
  const status = await pingMinecraft(MINECRAFT.host, MINECRAFT.port);
  if (status) {
    fehlschlaege = 0;
    letzterStatus = status;
  } else {
    fehlschlaege += 1;
    if (fehlschlaege >= 2) letzterStatus = null;
  }
  setzePresence(client, letzterStatus);
  await kanalAktualisieren(client, letzterStatus);
}

export function aktuellerServerStatus(): ServerStatus | null {
  return letzterStatus;
}

export function starteSpielerzahl(client: Client) {
  // Erster Lauf sofort, damit der Status nach dem Start nicht leer bleibt.
  pingMinecraft(MINECRAFT.host, MINECRAFT.port).then((status) => {
    letzterStatus = status;
    setzePresence(client, status);
    kanalAktualisieren(client, status, true).catch(() => {});
  });
  setInterval(() => tick(client).catch((e) => console.error('❌ Spielerzahl:', e)), MINECRAFT.statusIntervallMs).unref?.();
  console.log(`🎮 Spielerzahl: ${MINECRAFT.host}:${MINECRAFT.port} (Status jede Minute, Kanal alle ${MINECRAFT.kanalIntervallMs / 60_000} min)`);
}
