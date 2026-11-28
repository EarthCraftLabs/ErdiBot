import { Client } from 'discord.js';
import { GUILD_ID, TOKEN } from '../config';
import { infoKartePflegen, rollenNachrichtPflegen, ticketPanelPflegen } from '../panels';

/**
 * Einmalige (oder wiederholbare) Einrichtung der Nachrichten, die der Bot pflegt:
 *   npm run einrichten              → Infokarte, Ticket-Panel und Rollen-Nachricht bearbeiten
 *   npm run einrichten -- --neu     → Infos- und Ticket-Kanal vorher leeren und neu posten
 *
 * Läuft nur über die REST-API (ohne Gateway), stört den laufenden Bot also nicht.
 */
async function main() {
  const neu = process.argv.includes('--neu');
  const client = new Client({ intents: [] });
  client.token = TOKEN;
  client.rest.setToken(TOKEN);
  // Ohne Gateway kennt discord.js den Server nicht – ohne ihn erkennt es Guild-Kanäle nicht.
  await client.guilds.fetch(GUILD_ID);

  const info = await infoKartePflegen(client, neu);
  console.log(`ℹ️  Infokarte ${info.aktion}${info.geloescht ? ` (${info.geloescht} gelöscht)` : ''}: ${info.nachricht.url}`);

  const panel = await ticketPanelPflegen(client, neu);
  console.log(`🎫 Ticket-Panel ${panel.aktion}${panel.geloescht ? ` (${panel.geloescht} gelöscht)` : ''}: ${panel.nachricht.url}`);

  const rollen = await rollenNachrichtPflegen(client);
  console.log(`🔔 Rollen-Nachricht aktualisiert: ${rollen.url}`);

  client.destroy();
}

main().catch((error) => {
  console.error('❌ Einrichtung fehlgeschlagen:', error);
  process.exit(1);
});
