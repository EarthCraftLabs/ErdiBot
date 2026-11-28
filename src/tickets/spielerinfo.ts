import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  ModalSubmitInteraction,
  TextInputBuilder,
  TextInputStyle
} from 'discord.js';
import { getTicket, getTicketHistoryByUser } from '../database';
import { checkTicketActionAllowed } from './handler';
import { parseSqliteUtc } from '../utils/format';
import { FARBE, WEBSITE } from '../config';
import { websiteGet, websiteKonfiguriert } from '../website/client';

// Spielerinfo im Ticket: Anmeldung zur Episode (Minecraft-Name, Whitelist), Bewerbungen und
// Team-Rang – alles von der Website (/api/discord-bot/spielerinfo). Angezeigt wird nur ephemer
// für das Teammitglied, das den Button drückt: Den Ticket-Kanal sieht auch der Spieler.

type Bewerbung = {
  reference: string;
  bereich: string;
  status: string;
  eingereicht: string;
  entschiedenVon: string | null;
  entschiedenAm: string | null;
};

type SpielerInfo = {
  discordId: string | null;
  discordUsername: string | null;
  anmeldung: {
    minecraftName: string;
    minecraftUuid: string | null;
    whitelisted: boolean;
    angemeldetAm: string;
  } | null;
  bewerbungen: Bewerbung[];
  team: {
    rang: string | null;
    istTeam: boolean;
    minecraftName: string | null;
    seitEpisode: string | null;
  } | null;
};

type Abfrage = { discordId: string } | { spieler: string };
type Ergebnis = { status: 'gefunden'; info: SpielerInfo } | { status: 'unbekannt' } | { status: 'fehler'; grund: string };

export async function ladeSpielerInfo(abfrage: Abfrage): Promise<Ergebnis> {
  if (!websiteKonfiguriert()) {
    return { status: 'fehler', grund: 'BOT_API_SECRET fehlt in der Bot-Konfiguration.' };
  }

  const params = new URLSearchParams('discordId' in abfrage ? { discordId: abfrage.discordId } : { spieler: abfrage.spieler });
  try {
    const res = await websiteGet(`/api/discord-bot/spielerinfo?${params}`, 8000);
    if (!res.ok) {
      console.error(`❌ Spielerinfo: Website antwortete mit HTTP ${res.status}`);
      return { status: 'fehler', grund: res.status === 400 ? 'Ungültiger Name.' : `Website antwortete mit HTTP ${res.status}.` };
    }
    const body = (await res.json()) as { ok: boolean; gefunden?: boolean; info?: SpielerInfo };
    if (!body.ok) return { status: 'fehler', grund: 'Website meldete einen Fehler.' };
    if (!body.gefunden || !body.info) return { status: 'unbekannt' };
    return { status: 'gefunden', info: body.info };
  } catch (error) {
    console.error('❌ Spielerinfo: Website nicht erreichbar:', error);
    return { status: 'fehler', grund: 'Website nicht erreichbar.' };
  }
}

/** Discord-Zeitstempel – wird beim Betrachter in seiner Zeitzone angezeigt. */
function zeit(wert: string | number | Date | null | undefined, stil: 'd' | 'f' | 'R' = 'd'): string {
  if (wert === null || wert === undefined) return '–';
  const ms =
    wert instanceof Date ? wert.getTime() : typeof wert === 'number' ? wert : parseSqliteUtc(String(wert)).getTime();
  if (!Number.isFinite(ms)) return '–';
  return `<t:${Math.floor(ms / 1000)}:${stil}>`;
}

function feldwert(zeilen: string[]): string {
  let wert = '';
  for (const zeile of zeilen) {
    const naechster = wert ? `${wert}\n${zeile}` : zeile;
    if (naechster.length > 1000) return `${wert}\n…`;
    wert = naechster;
  }
  return wert || '–';
}

const STATUS_SYMBOL: Record<string, string> = {
  offen: '🟡',
  angenommen: '✅',
  abgelehnt: '❌',
  zurueckgezogen: '⚪'
};

type DiscordKontext = {
  userId: string;
  accountErstellt: Date | null;
  beigetreten: Date | null;
  tickets: { total: number; lastCreatedAt: string | null } | null;
};

function discordZeilen(k: DiscordKontext): string[] {
  const zeilen = [`<@${k.userId}>`];
  if (k.accountErstellt) zeilen.push(`Account erstellt: ${zeit(k.accountErstellt)}`);
  if (k.beigetreten) zeilen.push(`Server beigetreten: ${zeit(k.beigetreten)}`);
  if (k.tickets) {
    const letztes = k.tickets.lastCreatedAt ? ` (letztes ${zeit(k.tickets.lastCreatedAt, 'R')})` : '';
    zeilen.push(`Frühere Tickets: **${k.tickets.total}**${letztes}`);
  }
  return zeilen;
}

export function baueSpielerInfoEmbed(info: SpielerInfo, kontext: DiscordKontext | null): EmbedBuilder {
  const mcName = info.anmeldung?.minecraftName || info.team?.minecraftName || null;
  const titel = mcName || info.discordUsername || 'Unbekannt';

  const embed = new EmbedBuilder()
    .setColor(FARBE.marke)
    .setTitle(`🔎 Spielerinfo: ${titel}`)
    .setURL(`${WEBSITE.teamhub}#spieler`)
    .setThumbnail(mcName ? `https://mc-heads.net/avatar/${encodeURIComponent(info.anmeldung?.minecraftUuid || mcName)}/64` : null)
    .setFooter({ text: 'Nur für dich sichtbar · Details im Teamhub (Titel anklicken)' })
    .setTimestamp();

  const zeilen: string[] = [];
  if (info.discordId) zeilen.push(`Discord: <@${info.discordId}>${info.discordUsername ? ` (\`${info.discordUsername}\`)` : ''}`);
  else zeilen.push('Discord: nicht bekannt');
  if (mcName) zeilen.push(`Minecraft: \`${mcName}\``);
  embed.setDescription(zeilen.join('\n'));

  embed.addFields({
    name: '🎟️ Anmeldung Episode 3',
    value: info.anmeldung
      ? [
          `Angemeldet als **${info.anmeldung.minecraftName}** am ${zeit(info.anmeldung.angemeldetAm)}`,
          info.anmeldung.whitelisted ? '✅ Auf der Whitelist' : '⏳ Noch nicht auf der Whitelist',
          info.anmeldung.minecraftUuid ? `UUID: \`${info.anmeldung.minecraftUuid}\`` : null
        ]
          .filter(Boolean)
          .join('\n')
      : '❌ Nicht angemeldet',
    inline: false
  });

  if (info.team && (info.team.istTeam || info.team.rang)) {
    embed.addFields({
      name: '🛡️ Team',
      value: [
        info.team.rang ? `Rang: **${info.team.rang}**` : 'Kein Rang',
        info.team.seitEpisode ? `Dabei seit: ${info.team.seitEpisode}` : null
      ]
        .filter(Boolean)
        .join('\n'),
      inline: true
    });
  }

  embed.addFields({
    name: `📨 Bewerbungen (${info.bewerbungen.length})`,
    value:
      info.bewerbungen.length === 0
        ? 'Keine Bewerbungen'
        : feldwert(
            info.bewerbungen.map(
              (b) =>
                `${STATUS_SYMBOL[b.status] ?? '•'} \`${b.reference}\` ${b.bereich} · ${b.status} · ${zeit(b.eingereicht)}` +
                (b.entschiedenVon ? ` — von ${b.entschiedenVon}` : '')
            )
          ),
    inline: false
  });

  if (kontext) embed.addFields({ name: '💬 Discord', value: feldwert(discordZeilen(kontext)) });
  return embed;
}

function sucheButtonZeile(ticketId: number): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`ticket_info_suche_${ticketId}`)
      .setLabel('Anderen Spieler nachschlagen')
      .setEmoji('🔍')
      .setStyle(ButtonStyle.Secondary)
  );
}

async function ladeDiscordKontext(interaction: ButtonInteraction, userId: string, ticketId: number): Promise<DiscordKontext> {
  const user = await interaction.client.users.fetch(userId).catch(() => null);
  const member = await interaction.guild?.members.fetch(userId).catch(() => null);
  let tickets: DiscordKontext['tickets'] = null;
  try {
    tickets = getTicketHistoryByUser(userId, ticketId);
  } catch (error) {
    console.error('❌ Spielerinfo: Ticket-Historie nicht lesbar:', error);
  }
  return { userId, accountErstellt: user?.createdAt ?? null, beigetreten: member?.joinedAt ?? null, tickets };
}

/** Button „Spielerinfo“ im Ticket: zeigt die Infos zum Ersteller des Tickets. */
async function zeigeTicketErsteller(interaction: ButtonInteraction, ticketId: number) {
  await interaction.deferReply({ ephemeral: true });

  const denyReason = await checkTicketActionAllowed(interaction, ticketId);
  if (denyReason) {
    await interaction.editReply({ content: denyReason });
    return;
  }

  const ticket = getTicket(ticketId);
  if (!ticket) {
    await interaction.editReply({ content: '❌ Ticket nicht gefunden.' });
    return;
  }

  const [ergebnis, kontext] = await Promise.all([
    ladeSpielerInfo({ discordId: ticket.user_id }),
    ladeDiscordKontext(interaction, ticket.user_id, ticketId)
  ]);

  if (ergebnis.status === 'fehler') {
    await interaction.editReply({
      content: `❌ Spielerinfo konnte nicht geladen werden: ${ergebnis.grund}`,
      embeds: [new EmbedBuilder().setColor(FARBE.grau).setTitle(`💬 ${ticket.username}`).setDescription(feldwert(discordZeilen(kontext)))],
      components: [sucheButtonZeile(ticketId)]
    });
    return;
  }

  if (ergebnis.status === 'unbekannt') {
    const embed = new EmbedBuilder()
      .setColor(FARBE.grau)
      .setTitle(`🔎 Spielerinfo: ${ticket.username}`)
      .setDescription(
        'Zu diesem Discord-Account gibt es auf earthcraft.live **keine Anmeldung, keine Bewerbung und kein Team-Konto**.\n' +
          'Frag nach dem Minecraft-Namen und schlag ihn unten nach.'
      )
      .addFields({ name: '💬 Discord', value: feldwert(discordZeilen(kontext)) })
      .setFooter({ text: 'Nur für dich sichtbar' });
    await interaction.editReply({ embeds: [embed], components: [sucheButtonZeile(ticketId)] });
    return;
  }

  await interaction.editReply({ embeds: [baueSpielerInfoEmbed(ergebnis.info, kontext)], components: [sucheButtonZeile(ticketId)] });
  console.log(`🔎 Spielerinfo zu Ticket ${ticketId} von ${interaction.user.username} abgerufen`);
}

/** Button „Anderen Spieler nachschlagen“: öffnet das Namensformular. */
async function oeffneSuche(interaction: ButtonInteraction, ticketId: number) {
  const denyReason = await checkTicketActionAllowed(interaction, ticketId);
  if (denyReason) {
    await interaction.reply({ content: denyReason, ephemeral: true });
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(`ticket_info_modal_${ticketId}`)
    .setTitle('Spieler nachschlagen')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('spieler')
          .setLabel('Minecraft-Name oder Discord-ID')
          .setPlaceholder('z. B. Steve oder 123456789012345678')
          .setStyle(TextInputStyle.Short)
          .setMinLength(2)
          .setMaxLength(36)
          .setRequired(true)
      )
    );
  await interaction.showModal(modal);
}

export async function handleSpielerInfoButton(interaction: ButtonInteraction) {
  const suche = interaction.customId.startsWith('ticket_info_suche_');
  const ticketId = parseInt(interaction.customId.split('_').pop() || '', 10);
  if (suche) await oeffneSuche(interaction, ticketId);
  else await zeigeTicketErsteller(interaction, ticketId);
}

export async function handleSpielerInfoModal(interaction: ModalSubmitInteraction) {
  const ticketId = parseInt(interaction.customId.split('_').pop() || '', 10);
  await interaction.deferReply({ ephemeral: true });

  const denyReason = await checkTicketActionAllowed(interaction, ticketId);
  if (denyReason) {
    await interaction.editReply({ content: denyReason });
    return;
  }

  const eingabe = interaction.fields.getTextInputValue('spieler').trim();
  const abfrage = /^\d{15,25}$/.test(eingabe) ? { discordId: eingabe } : { spieler: eingabe };
  const ergebnis = await ladeSpielerInfo(abfrage);

  if (ergebnis.status === 'fehler') {
    await interaction.editReply({ content: `❌ Spielerinfo konnte nicht geladen werden: ${ergebnis.grund}`, components: [sucheButtonZeile(ticketId)] });
    return;
  }
  if (ergebnis.status === 'unbekannt') {
    await interaction.editReply({
      content: `❔ Zu **${eingabe.slice(0, 36)}** gibt es auf earthcraft.live keine Anmeldung, Bewerbung oder Team-Konto.`,
      components: [sucheButtonZeile(ticketId)]
    });
    return;
  }

  await interaction.editReply({ embeds: [baueSpielerInfoEmbed(ergebnis.info, null)], components: [sucheButtonZeile(ticketId)] });
}
