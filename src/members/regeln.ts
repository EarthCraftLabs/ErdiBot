import { GuildMember, PartialGuildMember } from 'discord.js';
import { ROLLEN } from '../config';

/**
 * Member-Rolle nach dem Regel-Popup von Discord (Membership Screening).
 *
 * Solange jemand die Regeln nicht bestätigt hat, ist `pending` gesetzt. Wechselt es auf
 * false, bekommt er die Member-Rolle. Bewusst ohne Direktnachricht.
 */
export async function handleRegelnAkzeptiert(alt: GuildMember | PartialGuildMember, neu: GuildMember) {
  if (!(alt.pending && !neu.pending)) return;
  if (!ROLLEN.member || neu.roles.cache.has(ROLLEN.member)) return;
  try {
    await neu.roles.add(ROLLEN.member, 'Server-Regeln akzeptiert');
    console.log(`✅ Member-Rolle an ${neu.user.username} vergeben (Regeln akzeptiert)`);
  } catch (error) {
    console.error(`❌ Member-Rolle an ${neu.user.username}:`, error);
  }
}
