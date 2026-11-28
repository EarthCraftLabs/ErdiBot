export function formatDuration(ms: number): string {
  const seconds = Math.floor((ms / 1000) % 60);
  const minutes = Math.floor((ms / (1000 * 60)) % 60);
  const hours = Math.floor((ms / (1000 * 60 * 60)) % 24);
  const days = Math.floor(ms / (1000 * 60 * 60 * 24));

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}t`);
  if (hours > 0) parts.push(`${hours}std`);
  if (minutes > 0) parts.push(`${minutes}min`);
  if (seconds > 0 || parts.length === 0) parts.push(`${seconds}sek`);

  return parts.join(' ');
}

export function formatStars(rating: number): string {
  return '⭐'.repeat(rating);
}

export function dt(date: Date): string {
  return date.toLocaleString('de-DE', { timeZone: 'Europe/Berlin' });
}

/**
 * Liest einen SQLite-Zeitstempel ("YYYY-MM-DD HH:MM:SS", ohne Zonenkennung) als UTC.
 *
 * `created_at TEXT NOT NULL DEFAULT (datetime('now'))` in database.ts speichert korrekt,
 * aber `datetime('now')` liefert UTC - ohne dieses "Z"-Anhaengen liest new Date() den
 * String als lokale Zeit des Prozesses. Gleiches Vorgehen wie schon in manager.ts
 * (`new Date(ticket.created_at + 'Z')`), hier fuer die Transkript-Ausgabe zentralisiert.
 * Ist bereits eine Zonenkennung vorhanden (z. B. "Z" oder "+02:00"), wird nicht nochmal
 * verschoben.
 */
export function parseSqliteUtc(value: string): Date {
  const trimmed = value.trim();
  if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(trimmed)) {
    return new Date(trimmed);
  }
  return new Date(`${trimmed.replace(' ', 'T')}Z`);
}

/**
 * Formatiert einen SQLite-Zeitstempel fuer die Transkript-Ausgabe: deutsches
 * Datumsformat, Berliner Ortszeit, mit Zeitzonen-Kennzeichnung, damit niemand mehr
 * raetseln muss, in welcher Zone die Uhrzeit steht.
 *
 * Seit 27.09.2026: vorher gab buildTranscriptText() `msg.created_at` (bzw.
 * `ticket.created_at`/`claimed_at`/`closed_at`) roh aus - das ist UTC und stand im
 * Transkript zwei (Sommerzeit) bzw. eine (Winterzeit) Stunde zu frueh.
 */
export function formatTranscriptTimestamp(sqliteTimestamp: string): string {
  const date = parseSqliteUtc(sqliteTimestamp);
  const formatted = new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
  return `${formatted} Uhr (Europe/Berlin)`;
}
