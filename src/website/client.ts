import { WEBSITE } from '../config';

/**
 * Gemeinsamer Zugang zu den `/api/discord-bot/*`-Routen der Website.
 * Jede Anfrage trägt `x-bot-secret` (= BOT_API_SECRET der Website).
 */

export function websiteKonfiguriert(): boolean {
  return Boolean(WEBSITE.secret);
}

export async function websiteGet(pfad: string, timeoutMs = 10_000): Promise<Response> {
  return fetch(`${WEBSITE.url}${pfad}`, {
    headers: { 'x-bot-secret': WEBSITE.secret },
    signal: AbortSignal.timeout(timeoutMs)
  });
}

export async function websitePost(pfad: string, body: unknown, timeoutMs = 10_000): Promise<Response> {
  return fetch(`${WEBSITE.url}${pfad}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-bot-secret': WEBSITE.secret },
    body: JSON.stringify(body ?? {}),
    signal: AbortSignal.timeout(timeoutMs)
  });
}

/** Holt JSON oder wirft mit Status und Antwortanfang – für die Sync-Läufe. */
export async function websiteJson<T>(antwort: Promise<Response>, was: string): Promise<T> {
  const res = await antwort;
  if (!res.ok) {
    const text = (await res.text().catch(() => '')).slice(0, 200);
    throw new Error(`${was}: HTTP ${res.status} ${text}`);
  }
  return (await res.json()) as T;
}
