import {
  Client,
  TextChannel,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} from 'discord.js';
import { getTicket, updateTicketStatus, setTicketStatsMessage, getTicketMessages, getTicketRating } from '../database';
import { updateChannelStatus, buildTranscriptText, transcriptFileName, SUPPORT_FOOTER } from './handler';
import { formatDuration } from '../utils/format';
import { FARBE, KANAELE } from '../config';
import { websiteKonfiguriert, websitePost } from '../website/client';

const TICKET_TRANSCRIPT_CHANNEL_ID = KANAELE.transkripte;

/**
 * Kürzt den Schließ-Grund defensiv auf eine für Embeds sichere Länge.
 * Discord erlaubt max. 1024 Zeichen pro Embed-Feld; alte Tickets können noch
 * längere Gründe enthalten (das Modal-Limit gilt erst ab jetzt).
 */
function truncateReason(reason: string): string {
  return reason.length > 1000 ? `${reason.slice(0, 997)}...` : reason;
}

async function fetchAvatarUrl(client: Client, userId: string): Promise<string | null> {
  try {
    const user = await client.users.fetch(userId, { force: false });
    return user.displayAvatarURL({ size: 64, extension: 'png' });
  } catch {
    return null;
  }
}

async function uploadTranscript(ticketId: number, closedAt: string, client: Client, closeReason: string | null = null): Promise<void> {
  if (!websiteKonfiguriert()) {
    console.warn(`⚠️ Transkript-Upload übersprungen (BOT_API_SECRET nicht gesetzt) – Ticket ${ticketId}`);
    return;
  }

  try {
    const ticket = getTicket(ticketId);
    if (!ticket) return;

    const messages = getTicketMessages(ticketId);
    const ratingRow = getTicketRating(ticketId);

    // Fetch avatars for all unique message authors in parallel
    const uniqueAuthorIds = [...new Set(messages.map((m: any) => m.author_id as string))];
    const avatarResults = await Promise.allSettled(
      uniqueAuthorIds.map(id => fetchAvatarUrl(client, id))
    );
    const avatarMap: Record<string, string | null> = {};
    uniqueAuthorIds.forEach((id, i) => {
      const r = avatarResults[i];
      avatarMap[id] = r.status === 'fulfilled' ? r.value : null;
    });

    // Fetch ticket creator's avatar (might already be in avatarMap)
    const userAvatarUrl = avatarMap[ticket.user_id] ?? await fetchAvatarUrl(client, ticket.user_id);

    const payload = {
      ticket_id: ticket.id,
      discord_user_id: ticket.user_id,
      username: ticket.username,
      user_avatar_url: userAvatarUrl,
      category: ticket.category,
      claimed_by_id: ticket.claimed_by ?? null,
      claimed_by_username: ticket.claimed_by_username ?? null,
      close_reason: closeReason,
      messages: messages.map((m: any) => ({
        author_id: m.author_id,
        author_username: m.author_username,
        avatar_url: avatarMap[m.author_id] ?? null,
        content: m.content,
        created_at: m.created_at,
      })),
      rating: ratingRow ? ratingRow.rating : null,
      ticket_created_at: ticket.created_at,
      claimed_at: ticket.claimed_at ?? null,
      closed_at: closedAt,
    };

    const res = await websitePost('/api/discord-bot/tickets', payload, 15000);

    // fetch wirft bei HTTP-Fehlerstatus nicht – ohne diese Prüfung schlägt der Upload still fehl.
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 300);
      console.error(`❌ Transkript-Upload für Ticket ${ticketId} fehlgeschlagen: HTTP ${res.status} – ${body}`);
      return;
    }

    console.log(`📤 Transcript für Ticket ${ticketId} hochgeladen`);
  } catch (err) {
    console.error(`❌ Fehler beim Hochladen des Transcripts für Ticket ${ticketId}:`, err);
  }
}

/**
 * Trägt eine nach dem Schließen abgegebene Bewertung am Website-Transkript nach.
 * Kommt die Bewertung, während der Transkript-Upload noch läuft (404), wird
 * einmal verzögert wiederholt.
 */
export async function uploadTicketRating(ticketId: number, rating: number, retry = true): Promise<void> {
  if (!websiteKonfiguriert()) return;

  try {
    const res = await websitePost('/api/discord-bot/tickets/rating', { ticket_id: ticketId, rating }, 15000);

    if (res.status === 404 && retry) {
      setTimeout(() => { uploadTicketRating(ticketId, rating, false).catch(console.error); }, 15000);
      return;
    }

    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 300);
      console.error(`❌ Bewertungs-Nachtrag für Ticket ${ticketId} fehlgeschlagen: HTTP ${res.status} ${res.statusText} – ${body}`);
      return;
    }

    console.log(`📤 Bewertung für Ticket ${ticketId} an die Website übertragen`);
  } catch (err) {
    console.error(`❌ Fehler beim Bewertungs-Nachtrag für Ticket ${ticketId}:`, err);
  }
}

/**
 * Postet das Transkript eines geschlossenen Tickets als Embed + .txt-Datei
 * in den dafür vorgesehenen Discord-Channel.
 * Gibt die Message-ID zurück, damit eine spätere Bewertung nachgetragen werden kann.
 */
export async function postTranscriptToChannel(
  ticket: any,
  client: Client,
  info: { closedBy?: string; reason?: string; durationLabel: string; durationStr: string; canRequestRating: boolean }
): Promise<string | null> {
  if (!TICKET_TRANSCRIPT_CHANNEL_ID) {
    console.warn(`⚠️ Kein DISCORD_TICKET_TRANSCRIPT_CHANNEL_ID gesetzt – Transkript für Ticket ${ticket.id} wird nicht gepostet`);
    return null;
  }

  try {
    const channel = (await client.channels.fetch(TICKET_TRANSCRIPT_CHANNEL_ID)) as TextChannel;
    if (!channel?.isTextBased()) {
      console.error(`❌ Transkript-Channel ${TICKET_TRANSCRIPT_CHANNEL_ID} ist kein Text-Channel`);
      return null;
    }

    const messages = getTicketMessages(ticket.id);

    const embed = new EmbedBuilder()
      .setColor(FARBE.blau)
      .setTitle(`📄 Transkript – Ticket #${String(ticket.id).padStart(4, '0')}`)
      .addFields(
        { name: '👤 Erstellt von', value: `<@${ticket.user_id}>\n\`${ticket.username}\``, inline: true },
        { name: '🏷️ Kategorie', value: ticket.category, inline: true },
        { name: '🔒 Geschlossen von', value: info.closedBy || 'Unbekannt', inline: true },
        { name: '🛡️ Bearbeitet von', value: ticket.claimed_by_username || 'Nicht übernommen', inline: true },
        { name: `⏱️ ${info.durationLabel}`, value: info.durationStr, inline: true },
        { name: '💬 Nachrichten', value: String(messages.length), inline: true }
      )
      .setFooter({ text: info.canRequestRating ? 'Bewertung steht aus...' : 'Bewertung nicht möglich' })
      .setTimestamp();

    if (info.reason) {
      embed.addFields({ name: '📝 Grund', value: truncateReason(info.reason), inline: false });
    }

    const buffer = Buffer.from(buildTranscriptText(ticket, messages), 'utf-8');
    const sent = await channel.send({
      embeds: [embed],
      files: [{ attachment: buffer, name: transcriptFileName(ticket.id) }]
    });

    console.log(`📄 Transkript für Ticket ${ticket.id} in Channel gepostet`);
    return sent.id;
  } catch (err) {
    console.error(`❌ Fehler beim Posten des Transkripts für Ticket ${ticket.id}:`, err);
    return null;
  }
}

export async function closeTicket(ticketId: number, client: Client, closedBy?: string, reason?: string): Promise<boolean> {
  try {
    const ticket = getTicket(ticketId);
    if (!ticket) return false;

    const wasClaimed = ticket.status === 'claimed' && ticket.claimed_by;
    const isSelfRated = Boolean(ticket.claimed_by && ticket.claimed_by === ticket.user_id);
    const canRequestRating = Boolean(wasClaimed && !isSelfRated);

    // Berechne Dauer
    const createdAt = new Date(ticket.created_at + 'Z');
    const closedAt = new Date();

    let durationMs: number;
    let durationLabel: string;

    if (wasClaimed && ticket.claimed_at) {
      const claimedAt = new Date(ticket.claimed_at + 'Z');
      durationMs = closedAt.getTime() - claimedAt.getTime();
      durationLabel = 'Bearbeitungszeit';
    } else {
      durationMs = closedAt.getTime() - createdAt.getTime();
      durationLabel = 'Dauer';
    }

    const durationStr = formatDuration(durationMs);

    const closedAtStr = closedAt.toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
    updateTicketStatus(ticketId, 'closed');

    // Transkript in den Discord-Transkript-Channel posten (mit bereits gesetztem
    // closed_at / Status aus der DB).
    const closedTicket = getTicket(ticketId) ?? ticket;
    const transcriptMessageId = await postTranscriptToChannel(closedTicket, client, {
      closedBy,
      reason,
      durationLabel,
      durationStr,
      canRequestRating
    });

    // Eine später abgegebene Bewertung wird an der Transkript-Nachricht nachgetragen.
    if (transcriptMessageId) {
      setTicketStatsMessage(ticketId, transcriptMessageId);
    }

    // Save transcript to admin panel (fire-and-forget)
    uploadTranscript(ticketId, closedAtStr, client, reason ?? null).catch(console.error);

    await updateChannelStatus(ticket.channel_id, 'closed', client);

    const channel = (await client.channels.fetch(ticket.channel_id)) as TextChannel;
    if (channel) {
      let description = closedBy
        ? `Dieses Ticket wurde von **${closedBy}** geschlossen.\n\n`
        : `Dieses Ticket wurde geschlossen.\n\n`;

      if (reason) description += `**Grund:** ${truncateReason(reason)}\n\n`;

      description += `Dieser Channel wird in **10 Sekunden** gelöscht.\n\n`;
      if (canRequestRating) {
        description += `Du erhältst gleich eine Nachricht, um den Support zu bewerten.`;
      }

      const embed = new EmbedBuilder()
        .setColor(FARBE.grau)
        .setTitle('✅ Ticket geschlossen')
        .setDescription(description)
        .setTimestamp();

      // Fehler beim Senden dürfen die Channel-Löschung nicht verhindern,
      // sonst bliebe der Channel bei DB-Status 'closed' dauerhaft bestehen.
      try {
        await channel.send({ embeds: [embed] });
      } catch (err) {
        console.error('Fehler beim Senden der Schließen-Nachricht:', err);
      }

      setTimeout(async () => {
        try {
          await channel.delete();
          console.log(`🗑️ Ticket-Channel ${ticket.channel_id} gelöscht`);
        } catch (err) {
          console.error('Fehler beim Löschen des Channels:', err);
        }
      }, 10000);
    }

    if (canRequestRating) {
      await sendRatingRequest(ticket, client);
    }

    console.log(`✅ Ticket ${ticketId} geschlossen`);
    return true;
  } catch (error) {
    console.error('Fehler beim Schließen des Tickets:', error);
    return false;
  }
}

async function sendRatingRequest(ticket: any, client: Client) {
  try {
    const user = await client.users.fetch(ticket.user_id);
    const question =
      `Wie zufrieden warst du mit dem Support von **${ticket.claimed_by_username}**?\n` +
      `Bitte bewerte von 1 (sehr unzufrieden) bis 5 (sehr zufrieden).`;

    const embed = new EmbedBuilder()
      .setColor(FARBE.bernstein)
      .setTitle('⭐ Bewerte den Support')
      .setDescription(
        `Dein Ticket **#${String(ticket.id).padStart(4, '0')}** wurde geschlossen.\n\n` + question
      )
      .setFooter({ text: `${SUPPORT_FOOTER} • Dein Feedback hilft uns!` })
      .setTimestamp();

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`rate_ticket_${ticket.id}_1`).setLabel('1 ⭐').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`rate_ticket_${ticket.id}_2`).setLabel('2 ⭐').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`rate_ticket_${ticket.id}_3`).setLabel('3 ⭐').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`rate_ticket_${ticket.id}_4`).setLabel('4 ⭐').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`rate_ticket_${ticket.id}_5`).setLabel('5 ⭐').setStyle(ButtonStyle.Success)
    );

    await user.send({ embeds: [embed], components: [row] });
    console.log(`📨 Rating-Anfrage an ${ticket.username} gesendet`);
  } catch (error) {
    console.error('Fehler beim Senden der Rating-Anfrage:', error);
  }
}
