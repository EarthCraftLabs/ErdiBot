import dotenv from 'dotenv';
dotenv.config({ quiet: true });

/**
 * Alle IDs und Einstellungen des ErdiBots an einer Stelle.
 *
 * Jeder Wert lässt sich über die gleichnamige Variable in der `.env` überschreiben;
 * ohne Eintrag gilt der EarthCraft-Standard dahinter. So bleibt die `.env` kurz
 * (Token und Geheimnis), und trotzdem ist nichts fest im Code vergraben.
 */

function wert(name: string, standard: string): string {
  const v = process.env[name];
  return v !== undefined && v.trim() !== '' ? v.trim() : standard;
}

function liste(name: string, standard: string): string[] {
  return wert(name, standard)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export const TOKEN = process.env.DISCORD_BOT_TOKEN || '';

export const GUILD_ID = wert('DISCORD_GUILD_ID', '1312899895686074418');

/** Markenfarbe der Website (Akzent `#56e08c`, siehe earthcraft-website/app/globals.css). */
export const FARBE = {
  marke: 0x56e08c,
  markeDunkel: 0x1d6b41,
  bernstein: 0xf2c14e,
  blau: 0x4aa3d9,
  koralle: 0xe0725a,
  grau: 0x6f7d75
};

export const MARKE = {
  name: 'EarthCraft',
  footer: 'EarthCraft • Golden Gaming',
  logo: 'https://earthcraft.live/ec/logo.png',
  banner: 'https://earthcraft.live/ec/team-banner.png'
};

export const ROLLEN = {
  /** „[ EARTHCRAFT ] TEAM“: sieht und bearbeitet Tickets, wird gepingt. */
  team: wert('DISCORD_TEAM_ROLE_ID', '1423425295741878396'),
  /** „Admin“: zusätzlich zur Discord-Berechtigung Administrator. */
  admin: wert('DISCORD_ADMIN_ROLE_ID', '1318728022953824329'),
  /** „Member“: kommt nach dem Akzeptieren der Server-Regeln. */
  member: wert('DISCORD_MEMBER_ROLE_ID', '1318728028288978995')
};

/** Benachrichtigungs-Rollen der Rollen-Nachricht. Die Button-IDs stammen vom alten Bot. */
export const NOTIFY_ROLLEN = [
  {
    buttonId: 'role_everyInfo',
    rolle: wert('DISCORD_ROLE_EVERY_INFO', '1438302116937469952'),
    label: 'Alle News',
    emoji: '📢',
    beschreibung: 'Bei jeder Info und Ankündigung'
  },
  {
    buttonId: 'role_changelog',
    rolle: wert('DISCORD_ROLE_CHANGELOG', '1426884487425560636'),
    label: 'Changelogs',
    emoji: '📋',
    beschreibung: 'Bei neuen Changelogs'
  },
  {
    buttonId: 'role_goldenGamingNews',
    rolle: wert('DISCORD_ROLE_GG_NEWS', '1323085377594064957'),
    label: 'Golden Gaming News',
    emoji: '📰',
    beschreibung: 'Neuigkeiten aus dem Golden-Gaming-Netzwerk'
  }
] as const;

export const KANAELE = {
  spielerzahl: wert('DISCORD_PLAYER_COUNT_CHANNEL_ID', '1571614163866878055'),
  infos: wert('DISCORD_INFOS_CHANNEL_ID', '1318728054868021272'),
  rollen: wert('DISCORD_ROLES_CHANNEL_ID', '1571614162453270649'),
  /** Bestehende Benachrichtigungs-Nachricht in 🔔┃Rollen (wird nur bearbeitet). */
  rollenNachricht: wert('DISCORD_ROLES_MESSAGE_ID', '1571614241201590283'),
  regelwerk: wert('DISCORD_RULES_CHANNEL_ID', '1336814994679005324'),
  ticketPanel: wert('DISCORD_TICKET_CHANNEL_ID', '1318728085889355839'),
  /** 🗒️┃Logs: Ticket- und Voice-Support-Transkripte. */
  transkripte: wert('DISCORD_TICKET_TRANSCRIPT_CHANNEL_ID', '1318728078897447064'),
  /** 🗒️┃DC-Logs: Audit-Log (Beitritte, Austritte, gelöschte Nachrichten, Bans). */
  auditLog: wert('DISCORD_LOG_CHANNEL_ID', '1425966881302384650'),
  /** 🔹┃Warteraum */
  supportWarteraum: wert('DISCORD_SUPPORT_WAITING_ROOM_ID', '1318733395060199444'),
  /** 📝┃Team-Chat: neue Voice-Support-Anfragen. */
  supportMeldungen: wert('DISCORD_SUPPORT_NOTIFICATION_CHANNEL_ID', '1322361189275271168'),
  supportVoice: liste('DISCORD_SUPPORT_VOICE_CHANNEL_IDS', '1318728067450933288,1318733055153672313,1425904786582147203'),
  /** 🛑┃Support Beendet: hierhin verschiebt der Bot nach dem Voice-Support. */
  supportBeendet: wert('DISCORD_SUPPORT_ENDED_CHANNEL_ID', '1425904823064334397'),
  /** Kategorie 🌎 | Spieler Bereich: dort entstehen die eigenen Talks. */
  eigeneTalksKategorie: wert('DISCORD_TEMP_VOICE_CATEGORY_ID', '1318728046316097639'),
  /** 👥┃Teamtalk I: Anwesenheit bei laufender Besprechung. */
  besprechung: wert('DISCORD_MEETING_VOICE_CHANNEL_ID', '1318728070068436992')
};

export type TicketArt = 'Support' | 'Feature' | 'Bug';

export const TICKET_ARTEN: Record<TicketArt, { kategorie: string; emoji: string; button: string; text: string }> = {
  Support: {
    kategorie: wert('DISCORD_TICKET_CATEGORY_SUPPORT', '1416187907575644200'),
    emoji: '🆘',
    button: 'Support',
    text: 'Fragen, Probleme oder Anliegen rund um EarthCraft, den Server oder den Discord.'
  },
  Feature: {
    kategorie: wert('DISCORD_TICKET_CATEGORY_FEATURE', '1416190799057649714'),
    emoji: '💡',
    button: 'Feature-Idee',
    text: 'Du hast eine Idee, wie EarthCraft besser werden kann? Her damit.'
  },
  Bug: {
    kategorie: wert('DISCORD_TICKET_CATEGORY_BUG', '1416182606311063612'),
    emoji: '🐛',
    button: 'Bug melden',
    text: 'Etwas funktioniert nicht wie es soll? Beschreib, was passiert ist.'
  }
};

export const MINECRAFT = {
  host: wert('MINECRAFT_HOST', 'mc.earthcraft.live'),
  port: Number(wert('MINECRAFT_PORT', '25565')),
  /** Kanalname, `{online}` und `{max}` werden ersetzt. */
  kanalOnline: wert('PLAYER_CHANNEL_ONLINE', '🌐┃Spieler: {online}/{max}'),
  kanalOffline: wert('PLAYER_CHANNEL_OFFLINE', '🌐┃Server offline'),
  /** Discord erlaubt nur 2 Umbenennungen pro 10 Minuten. */
  kanalIntervallMs: Number(wert('PLAYER_CHANNEL_INTERVAL_MS', String(5 * 60_000))),
  statusIntervallMs: Number(wert('PLAYER_STATUS_INTERVAL_MS', String(60_000)))
};

export const WEBSITE = {
  /** Interne Adresse der Website (Next.js unter PM2). */
  url: wert('WEBSITE_INTERNAL_URL', 'http://localhost:3000').replace(/\/+$/, ''),
  /** Gemeinsames Geheimnis, geht als `x-bot-secret` mit (= BOT_API_SECRET der Website). */
  secret: process.env.BOT_API_SECRET || '',
  teamhub: 'https://earthcraft.live/teamhub'
};

export const LINKS = {
  website: 'https://earthcraft.live',
  linktree: 'https://earthcraft.live/links',
  anmelden: 'https://earthcraft.live/anmelden',
  creator: 'https://earthcraft.live/creator',
  regelwerkEarthcraft: 'https://docs.google.com/document/d/1qUJLBq8qoRUjkIWcIJqpEwYADQYTMKLWlI9iJC7kIEA/edit?usp=sharing',
  regelwerkGoldenGaming: 'https://drive.google.com/file/d/1hPYoImVs_FaqXMcopNc2EefEUrTMJtIi/view?usp=drive_link',
  discordEarthcraft: 'https://discord.gg/kuHhUf5yMt',
  discordGoldenGaming: 'https://discord.gg/vaVuhPxAu4'
};
