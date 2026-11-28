import Database from 'better-sqlite3';
import { join } from 'path';
import { mkdirSync } from 'fs';

const DATA_DIR = join(__dirname, '..', 'data');
const DB_PATH = join(DATA_DIR, 'erdibot.db');

mkdirSync(DATA_DIR, { recursive: true });

let db: Database.Database;

export function getDb(): Database.Database {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    initSchema(db);
  }
  return db;
}

function initSchema(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      claimed_by TEXT,
      claimed_by_username TEXT,
      stats_message_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      claimed_at TEXT,
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS ticket_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL REFERENCES tickets(id),
      author_id TEXT NOT NULL,
      author_username TEXT NOT NULL,
      content TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'discord',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ticket_ratings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id INTEGER NOT NULL UNIQUE REFERENCES tickets(id),
      rated_by TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      rated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS voice_support_ratings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      username TEXT NOT NULL,
      supporter_id TEXT NOT NULL,
      supporter_username TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
      session_start_time TEXT NOT NULL,
      rated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Kleine Schlüssel/Wert-Ablage: IDs der Nachrichten, die der Bot pflegt
    -- (Infokarte, Ticket-Panel), und der Kanal für eigene Talks.
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  console.log('✅ Datenbank-Schema initialisiert');
}

// ─── Einstellungen ────────────────────────────────────────────────────────────

export function getSetting(key: string): string | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string) {
  getDb()
    .prepare(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    )
    .run(key, value);
}

// ─── Tickets ──────────────────────────────────────────────────────────────────

export interface Ticket {
  id: number;
  channel_id: string;
  user_id: string;
  username: string;
  category: string;
  status: string;
  claimed_by: string | null;
  claimed_by_username: string | null;
  stats_message_id: string | null;
  created_at: string;
  claimed_at: string | null;
  closed_at: string | null;
}

export function getTicket(id: number): Ticket | undefined {
  return getDb().prepare('SELECT * FROM tickets WHERE id = ?').get(id) as Ticket | undefined;
}

export function getTicketByChannel(channelId: string): Ticket | undefined {
  return getDb().prepare('SELECT * FROM tickets WHERE channel_id = ?').get(channelId) as Ticket | undefined;
}

/** Offene (nicht geschlossene) Tickets eines Nutzers – für das Limit bei der Erstellung. */
export function countOpenTicketsByUser(userId: string): number {
  const result = getDb()
    .prepare(`SELECT COUNT(*) as count FROM tickets WHERE user_id = ? AND status != 'closed'`)
    .get(userId) as { count: number } | undefined;
  return result?.count ?? 0;
}

/** Zeitpunkt des zuletzt erstellten Tickets eines Nutzers (SQLite-UTC) – Grundlage des Mindestabstands. */
export function getLastTicketCreatedAt(userId: string): string | null {
  const result = getDb().prepare('SELECT MAX(created_at) as last FROM tickets WHERE user_id = ?').get(userId) as
    | { last: string | null }
    | undefined;
  return result?.last ?? null;
}

/** Bisherige Tickets eines Nutzers (für die Spielerinfo im Ticket), ohne das aktuelle. */
export function getTicketHistoryByUser(userId: string, excludeTicketId: number): { total: number; lastCreatedAt: string | null } {
  const result = getDb()
    .prepare(`SELECT COUNT(*) as total, MAX(created_at) as lastCreatedAt FROM tickets WHERE user_id = ? AND id != ?`)
    .get(userId, excludeTicketId) as { total: number; lastCreatedAt: string | null } | undefined;
  return { total: result?.total ?? 0, lastCreatedAt: result?.lastCreatedAt ?? null };
}

export function createTicket(channelId: string, userId: string, username: string, category: string): number {
  const result = getDb()
    .prepare(`INSERT INTO tickets (channel_id, user_id, username, category, status) VALUES (?, ?, ?, ?, 'open')`)
    .run(channelId, userId, username, category);
  return result.lastInsertRowid as number;
}

/** Nächste Ticket-Nummer; die Nummer im Kanalnamen entspricht der späteren Ticket-ID. */
export function getNextTicketNumber(): number {
  const result = getDb().prepare('SELECT MAX(id) as maxId FROM tickets').get() as { maxId: number | null };
  return (result?.maxId ?? 0) + 1;
}

export function updateTicketStatus(id: number, status: string, claimedBy?: string, claimedByUsername?: string) {
  if (status === 'claimed' && claimedBy) {
    getDb()
      .prepare(
        `UPDATE tickets SET status = 'claimed', claimed_by = ?, claimed_by_username = ?, claimed_at = datetime('now') WHERE id = ?`
      )
      .run(claimedBy, claimedByUsername, id);
  } else if (status === 'open') {
    getDb()
      .prepare(`UPDATE tickets SET status = 'open', claimed_by = NULL, claimed_by_username = NULL, claimed_at = NULL WHERE id = ?`)
      .run(id);
  } else if (status === 'closed') {
    getDb().prepare(`UPDATE tickets SET status = 'closed', closed_at = datetime('now') WHERE id = ?`).run(id);
  }
}

export function setTicketStatsMessage(id: number, statsMessageId: string) {
  getDb().prepare(`UPDATE tickets SET stats_message_id = ? WHERE id = ?`).run(statsMessageId, id);
}

export function saveTicketMessage(ticketId: number, authorId: string, authorUsername: string, content: string, source: string = 'discord') {
  getDb()
    .prepare(`INSERT INTO ticket_messages (ticket_id, author_id, author_username, content, source) VALUES (?, ?, ?, ?, ?)`)
    .run(ticketId, authorId, authorUsername, content, source);
}

export function getTicketMessages(ticketId: number): any[] {
  return getDb().prepare('SELECT * FROM ticket_messages WHERE ticket_id = ? ORDER BY created_at ASC, id ASC').all(ticketId) as any[];
}

export function getTicketRating(ticketId: number): any {
  return getDb().prepare('SELECT * FROM ticket_ratings WHERE ticket_id = ?').get(ticketId);
}

export function saveTicketRating(ticketId: number, ratedBy: string, rating: number) {
  getDb().prepare(`INSERT INTO ticket_ratings (ticket_id, rated_by, rating) VALUES (?, ?, ?)`).run(ticketId, ratedBy, rating);
}

export function saveVoiceRating(
  userId: string,
  username: string,
  supporterId: string,
  supporterUsername: string,
  rating: number,
  sessionStartTime: string
) {
  getDb()
    .prepare(
      `INSERT INTO voice_support_ratings (user_id, username, supporter_id, supporter_username, rating, session_start_time) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(userId, username, supporterId, supporterUsername, rating, sessionStartTime);
}

// ─── Bewertungs-Statistik ─────────────────────────────────────────────────────

export function getTicketRatingStats(userId?: string): any {
  if (userId) {
    return getDb()
      .prepare(
        `SELECT AVG(r.rating) as avg_rating, COUNT(r.id) as total_ratings
           FROM ticket_ratings r JOIN tickets t ON t.id = r.ticket_id
          WHERE t.claimed_by = ?`
      )
      .get(userId);
  }
  return getDb().prepare(`SELECT AVG(rating) as avg_rating, COUNT(id) as total_ratings FROM ticket_ratings`).get();
}

export function getVoiceRatingStats(userId?: string): any {
  if (userId) {
    return getDb()
      .prepare(`SELECT AVG(rating) as avg_rating, COUNT(id) as total_ratings FROM voice_support_ratings WHERE supporter_id = ?`)
      .get(userId);
  }
  return getDb().prepare(`SELECT AVG(rating) as avg_rating, COUNT(id) as total_ratings FROM voice_support_ratings`).get();
}

/** Bestbewertete Teammitglieder über Tickets und Voice-Support zusammen. */
export function getTopSupporters(): any[] {
  return getDb()
    .prepare(
      `SELECT supporter_id, supporter_username, AVG(rating) AS avg_rating, COUNT(*) AS total
         FROM (
           SELECT t.claimed_by AS supporter_id, t.claimed_by_username AS supporter_username, r.rating
             FROM ticket_ratings r JOIN tickets t ON t.id = r.ticket_id
            WHERE t.claimed_by IS NOT NULL
           UNION ALL
           SELECT supporter_id, supporter_username, rating FROM voice_support_ratings
         )
        GROUP BY supporter_id
        ORDER BY avg_rating DESC, total DESC
        LIMIT 5`
    )
    .all() as any[];
}

/** Anzahl abgeschlossener Tickets (für die Statistik). */
export function getTicketCounts(): { offen: number; geschlossen: number } {
  const row = getDb()
    .prepare(
      `SELECT SUM(CASE WHEN status != 'closed' THEN 1 ELSE 0 END) AS offen,
              SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) AS geschlossen
         FROM tickets`
    )
    .get() as { offen: number | null; geschlossen: number | null };
  return { offen: row?.offen ?? 0, geschlossen: row?.geschlossen ?? 0 };
}
