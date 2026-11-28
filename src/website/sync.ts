import { Client, Guild, VoiceState } from 'discord.js';
import { GUILD_ID, KANAELE } from '../config';
import { websiteGet, websiteJson, websiteKonfiguriert, websitePost } from './client';

/**
 * Regelmäßige Abgleiche mit der Website (früher sync/*.ts im alten Bot).
 *
 * Warum im Bot und nicht in der Website: Dort laufen unter PM2 drei Instanzen im
 * Cluster, ein Intervall würde dreifach feuern. Der Bot ist ein einzelner Prozess.
 */

const MINUTE = 60_000;

// ─── Hilfen ───────────────────────────────────────────────────────────────────

/**
 * Lädt alle Mitglieder und prüft, ob die Liste vollständig ist.
 *
 * Wichtig für den Rollen-Sync: Die Website entzieht jedem den Teamhub-Zugriff, der
 * nicht in der gemeldeten Liste steht. Eine halb geladene Mitgliederliste würde also
 * echtes Team aussperren. Deshalb lieber einen Lauf auslassen als falsch melden.
 */
async function ladeAlleMitglieder(client: Client): Promise<Guild | null> {
  const guild = await client.guilds.fetch(GUILD_ID);
  await mitgliederSicherstellen(guild);
  const erwartet = guild.memberCount;
  const geladen = guild.members.cache.size;
  if (erwartet > 0 && geladen < erwartet * 0.95) {
    console.warn(`⚠️ Mitgliederliste unvollständig (${geladen}/${erwartet}) – Lauf übersprungen`);
    return null;
  }
  return guild;
}

/**
 * Der Mitglieder-Cache wird beim Start komplett geladen und danach über die Gateway-Events
 * aktuell gehalten. Neu laden nur, wenn er unvollständig ist – Discord drosselt das Laden der
 * ganzen Liste (Opcode 8) stark, und mehrere Läufe kurz hintereinander scheitern sonst.
 */
export async function mitgliederSicherstellen(guild: Guild) {
  if (guild.members.cache.size >= guild.memberCount) return;
  await guild.members.fetch();
}

function wiederholen(name: string, intervallMs: number, ersterLaufMs: number, lauf: () => Promise<void>) {
  let laeuft = false;
  const tick = async () => {
    if (laeuft) return;
    laeuft = true;
    try {
      await lauf();
    } catch (error) {
      console.error(`❌ ${name}:`, error instanceof Error ? error.message : error);
    } finally {
      laeuft = false;
    }
  };
  setTimeout(tick, ersterLaufMs).unref?.();
  setInterval(tick, intervallMs).unref?.();
}

// ─── Rollen-Sync (alle 5 Minuten) ─────────────────────────────────────────────

interface RangRolle {
  rankId: number;
  name: string;
  discordRoleId: string;
  position: number;
}

interface SyncMitglied {
  discordId: string;
  discordUsername: string;
  displayName: string;
  avatarUrl: string | null;
  rankId: number;
}

/**
 * Gleicht die Teamhub-Ränge mit den Discord-Rollen ab: Website liefert die verknüpften
 * Ränge, der Bot schaut, wer die Rollen trägt, die Website übernimmt das Ergebnis.
 * Trägt jemand mehrere verknüpfte Rollen, gewinnt die kleinere `position`.
 */
async function rollenSync(client: Client) {
  const { ranks } = await websiteJson<{ ranks?: RangRolle[] }>(websiteGet('/api/discord-bot/rank-roles'), 'Rang-Rollen laden');
  if (!ranks || ranks.length === 0) return;

  const guild = await ladeAlleMitglieder(client);
  if (!guild) return;

  const sortiert = [...ranks].sort((a, b) => a.position - b.position);
  const mitglieder = new Map<string, SyncMitglied>();
  let fehlendeRollen = 0;

  for (const rang of sortiert) {
    const rolle = guild.roles.cache.get(rang.discordRoleId);
    if (!rolle) {
      fehlendeRollen += 1;
      console.warn(`⚠️ Discord-Rolle ${rang.discordRoleId} für Rang "${rang.name}" nicht gefunden`);
      continue;
    }
    rolle.members.forEach((member) => {
      if (member.user.bot || mitglieder.has(member.id)) return;
      mitglieder.set(member.id, {
        discordId: member.id,
        discordUsername: member.user.username,
        displayName: member.displayName || member.user.username,
        avatarUrl: member.user.displayAvatarURL({ extension: 'png', size: 128 }),
        rankId: rang.rankId
      });
    });
  }

  // Kein einziger Rang auffindbar: eher ein Fehler (falsche Guild, Rollen gelöscht) als
  // „niemand ist mehr im Team“. Dann nichts melden, sonst verliert das ganze Team den Zugriff.
  if (fehlendeRollen === sortiert.length) {
    console.warn('⚠️ Rollen-Sync: keine einzige verknüpfte Rolle gefunden – nichts gemeldet');
    return;
  }

  const ergebnis = await websiteJson<{ updated: number; revoked: number }>(
    websitePost('/api/discord-bot/role-sync', { members: [...mitglieder.values()] }, 30_000),
    'Rollen-Sync melden'
  );
  if (ergebnis.revoked > 0) {
    console.log(`🔄 Rollen-Sync: ${ergebnis.updated} aktualisiert, ${ergebnis.revoked} Zugriff entzogen`);
  }
}

// ─── Anmelde-Rolle nachtragen (alle 15 Minuten) ───────────────────────────────

/**
 * Vergeben wird die Rolle eigentlich sofort bei der Anmeldung auf der Website. Dieser Lauf
 * fängt ab, was dabei liegen geblieben ist. Nur hinzufügen, nie entfernen.
 */
async function anmeldeRollenSync(client: Client) {
  const { roleId, discordIds } = await websiteJson<{ roleId: string; discordIds: string[] }>(
    websiteGet('/api/discord-bot/registration-roles'),
    'Angemeldete laden'
  );
  if (!roleId || !discordIds?.length) return;

  const guild = await client.guilds.fetch(GUILD_ID);
  const rolle = guild.roles.cache.get(roleId) || (await guild.roles.fetch(roleId).catch(() => null));
  if (!rolle) {
    console.warn(`⚠️ Anmelde-Rolle ${roleId} nicht gefunden`);
    return;
  }

  await mitgliederSicherstellen(guild);
  let vergeben = 0;
  for (const discordId of discordIds) {
    const member = guild.members.cache.get(discordId);
    if (!member || member.roles.cache.has(roleId)) continue;
    try {
      await member.roles.add(rolle, 'Nachtrag: Anmeldung auf der Website');
      vergeben += 1;
    } catch (error) {
      console.error(`❌ Anmelde-Rolle für ${discordId} fehlgeschlagen:`, error);
    }
  }
  if (vergeben > 0) console.log(`🎟️ Anmelde-Rolle nachgetragen: ${vergeben} Mitglied(er)`);
}

// ─── Whitelist nachtragen (alle 10 Minuten) ───────────────────────────────────

let letzteOffen = -1;

async function whitelistNachtrag() {
  const daten = await websiteJson<{ pending: number; done: number; serverOffline: boolean }>(
    websitePost('/api/discord-bot/whitelist-pending', {}, 60_000),
    'Whitelist-Nachtrag'
  );
  if (daten.done > 0) {
    console.log(`✅ Whitelist nachgetragen: ${daten.done} eingetragen, ${daten.pending} noch offen`);
  } else if (daten.serverOffline && daten.pending > 0 && daten.pending !== letzteOffen) {
    // Normal zwischen den Episoden – nur bei Änderung vermerken, sonst läuft das Log voll.
    console.log(`⏳ ${daten.pending} Whitelist-Eintrag/-Einträge offen, Spielserver nicht erreichbar`);
  }
  letzteOffen = daten.pending;
}

// ─── Besprechungs-Anwesenheit (Sprachkanal) ───────────────────────────────────

/**
 * Meldet der Website, wer den Besprechungs-Sprachkanal betritt oder verlässt. Ohne laufende
 * Besprechung antwortet die Website mit `ok: false` – dann passiert nichts.
 */
export async function handleBesprechungsKanal(oldState: VoiceState, newState: VoiceState) {
  if (!websiteKonfiguriert() || !KANAELE.besprechung) return;
  const member = newState.member ?? oldState.member;
  if (!member || member.user.bot) return;

  const vorher = oldState.channelId === KANAELE.besprechung;
  const nachher = newState.channelId === KANAELE.besprechung;
  if (vorher === nachher) return;

  try {
    const res = await websitePost('/api/discord-bot/meetings/attendance', {
      discordId: member.id,
      status: nachher ? 'present' : 'absent'
    });
    // 404 = kein Teammitglied auf der Website – normal für Gäste im Kanal.
    if (!res.ok && res.status !== 404) {
      console.error(`❌ Anwesenheit für ${member.user.username}: HTTP ${res.status}`);
      return;
    }
    const daten = (await res.json().catch(() => null)) as { ok?: boolean; meetingId?: number } | null;
    if (daten?.ok) {
      console.log(`📋 Besprechung #${daten.meetingId}: ${member.user.username} ${nachher ? 'anwesend' : 'gegangen'}`);
    }
  } catch (error) {
    console.error('❌ Anwesenheit melden:', error);
  }
}

export function starteWebsiteSync(client: Client) {
  if (!websiteKonfiguriert()) {
    console.warn('⚠️ BOT_API_SECRET fehlt – Website-Anbindung (Rollen-Sync, Whitelist, Anmelde-Rolle) ist aus');
    return;
  }
  wiederholen('Rollen-Sync', 5 * MINUTE, 20_000, () => rollenSync(client));
  wiederholen('Anmelde-Rollen-Sync', 15 * MINUTE, 60_000, () => anmeldeRollenSync(client));
  wiederholen('Whitelist-Nachtrag', 10 * MINUTE, 45_000, whitelistNachtrag);
  console.log('🌐 Website-Sync gestartet (Rollen 5 min, Whitelist 10 min, Anmelde-Rolle 15 min)');
}
