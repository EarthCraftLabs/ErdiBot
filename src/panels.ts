import { Client, Message, Routes, TextChannel } from 'discord.js';
import { KANAELE } from './config';
import { getSetting, setSetting } from './database';
import { infoKarte } from './infos/karte';
import { rollenNachricht } from './roles/notify';
import { ticketPanelNachricht } from './tickets/panel';

/**
 * Die Nachrichten, die der Bot dauerhaft pflegt: Infokarte, Ticket-Panel, Rollen-Nachricht.
 *
 * Ohne `aufraeumen` wird die gespeicherte Nachricht bearbeitet (gleiche ID, kein neuer Ping).
 * Mit `aufraeumen` wird der Kanal geleert und die Nachricht neu gepostet.
 */

async function textKanal(client: Client, id: string): Promise<TextChannel> {
  const kanal = await client.channels.fetch(id);
  if (!kanal || !kanal.isTextBased() || kanal.isDMBased()) throw new Error(`Kanal ${id} ist kein Textkanal`);
  return kanal as TextChannel;
}

/** Löscht alle Nachrichten im Kanal. Jünger als 14 Tage geht gesammelt, ältere einzeln. */
export async function kanalLeeren(kanal: TextChannel): Promise<number> {
  let geloescht = 0;
  for (let runde = 0; runde < 20; runde++) {
    const nachrichten = await kanal.messages.fetch({ limit: 100 });
    if (nachrichten.size === 0) break;
    const grenze = Date.now() - 13.5 * 24 * 60 * 60 * 1000;
    const jung = nachrichten.filter((m) => m.createdTimestamp > grenze && !m.pinned);
    const alt = nachrichten.filter((m) => m.createdTimestamp <= grenze || m.pinned);
    if (jung.size > 1) geloescht += (await kanal.bulkDelete(jung, true)).size;
    else if (jung.size === 1) {
      await jung.first()!.delete();
      geloescht += 1;
    }
    for (const m of alt.values()) {
      await m.delete().catch((e) => console.error(`Nachricht ${m.id} nicht löschbar:`, e.message));
      geloescht += 1;
    }
  }
  return geloescht;
}

/** Builder (Embeds, Komponenten) in reines JSON für die REST-API umwandeln. */
function alsJson(wert: any): any {
  return wert && typeof wert.toJSON === 'function' ? wert.toJSON() : wert;
}

/**
 * Bearbeitet eine Nachricht direkt über die REST-API. `Message.edit()` setzt einen per Gateway
 * eingeloggten Client voraus; so funktioniert es auch im Einrichtungs-Skript.
 */
async function bearbeiten(client: Client, kanalId: string, nachrichtId: string, inhalt: any): Promise<Message> {
  const body: Record<string, unknown> = { allowed_mentions: { parse: [] } };
  if (inhalt.content !== undefined) body.content = inhalt.content;
  if (inhalt.embeds !== undefined) body.embeds = inhalt.embeds.map(alsJson);
  if (inhalt.components !== undefined) body.components = inhalt.components.map(alsJson);
  if (inhalt.flags !== undefined) body.flags = inhalt.flags;
  await client.rest.patch(Routes.channelMessage(kanalId, nachrichtId), { body });
  const kanal = await textKanal(client, kanalId);
  return kanal.messages.fetch({ message: nachrichtId, force: true });
}

async function gespeicherteNachricht(kanal: TextChannel, key: string): Promise<Message | null> {
  const id = getSetting(key);
  if (!id) return null;
  return kanal.messages.fetch(id).catch(() => null);
}

async function pflegen(
  client: Client,
  kanalId: string,
  key: string,
  inhalt: any,
  aufraeumen: boolean
): Promise<{ aktion: 'bearbeitet' | 'gepostet'; geloescht: number; nachricht: Message }> {
  const kanal = await textKanal(client, kanalId);

  if (!aufraeumen) {
    const alt = await gespeicherteNachricht(kanal, key);
    if (alt) {
      const nachricht = await bearbeiten(client, kanalId, alt.id, inhalt);
      return { aktion: 'bearbeitet', geloescht: 0, nachricht };
    }
  }

  const geloescht = aufraeumen ? await kanalLeeren(kanal) : 0;
  const nachricht = await kanal.send(inhalt);
  setSetting(key, nachricht.id);
  return { aktion: 'gepostet', geloescht, nachricht };
}

export function infoKartePflegen(client: Client, aufraeumen = false) {
  return pflegen(client, KANAELE.infos, 'nachricht.infokarte', infoKarte(), aufraeumen);
}

export function ticketPanelPflegen(client: Client, aufraeumen = false) {
  return pflegen(client, KANAELE.ticketPanel, 'nachricht.ticketpanel', ticketPanelNachricht(), aufraeumen);
}

/** Bearbeitet die bestehende Rollen-Nachricht (gleiche ID, die Rollen der Mitglieder bleiben). */
export async function rollenNachrichtPflegen(client: Client): Promise<Message> {
  return bearbeiten(client, KANAELE.rollen, KANAELE.rollenNachricht, rollenNachricht());
}
