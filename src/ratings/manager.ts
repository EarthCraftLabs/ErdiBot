import {
  ButtonInteraction,
  Client,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  TextChannel
} from 'discord.js';
import { saveVoiceRating } from '../database';
import { formatStars } from '../utils/format';
import { FARBE } from '../config';

interface SupportSession {
  userId: string;
  username: string;
  supporterId: string;
  supporterUsername: string;
  channelId: string;
  channelName: string;
  startTime: Date;
}

// Die Transkript-Nachricht im Support-Log, an deren Footer die Bewertung nachgetragen wird.
export interface TranscriptRef {
  channelId: string;
  messageId: string;
}

export const TRANSCRIPT_FOOTER = 'EarthCraft Voice-Support';

/**
 * Schreibt den Bewertungsstand in den Footer des Voice-Transkripts, damit das Team
 * Voice-Bewertungen dort sieht, wo es den Support-Fall ohnehin nachliest.
 */
export async function setTranscriptRatingFooter(client: Client, ref: TranscriptRef | null, bewertung: string) {
  if (!ref) return;
  try {
    const channel = (await client.channels.fetch(ref.channelId)) as TextChannel;
    if (!channel?.isTextBased()) return;
    const message = await channel.messages.fetch(ref.messageId);
    const embed = message.embeds[0];
    if (!embed) return;
    await message.edit({
      embeds: [EmbedBuilder.from(embed).setFooter({ text: `${TRANSCRIPT_FOOTER} • Bewertung: ${bewertung}` })]
    });
  } catch (err) {
    console.error('Fehler beim Nachtragen der Voice-Bewertung im Transkript:', err);
  }
}

// So lange kann eine Session nach Support-Ende noch bewertet werden.
const PENDING_VOICE_RATING_TTL_MS = 24 * 60 * 60 * 1000;

// Pending voice ratings: sessionId -> Session + Zeitstempel der Ablage
const pendingVoiceRatings = new Map<
  string,
  { session: SupportSession; storedAt: number; transcript: TranscriptRef | null }
>();

// Abgelaufene Einträge entfernen, damit die Map nicht unbegrenzt wächst.
function cleanupPendingVoiceRatings() {
  const now = Date.now();
  for (const [sessionId, entry] of pendingVoiceRatings.entries()) {
    if (now - entry.storedAt >= PENDING_VOICE_RATING_TTL_MS) {
      pendingVoiceRatings.delete(sessionId);
    }
  }
}

// Periodischer Cleanup für Sessions, die nie bewertet werden.
const pendingVoiceRatingCleanupTimer = setInterval(cleanupPendingVoiceRatings, 60 * 60 * 1000);
pendingVoiceRatingCleanupTimer.unref?.();

export function storePendingVoiceRating(sessionId: string, session: SupportSession, transcript: TranscriptRef | null) {
  pendingVoiceRatings.set(sessionId, { session, storedAt: Date.now(), transcript });
}

export async function handleVoiceRatingButton(interaction: ButtonInteraction, client: Client) {
  const parts = interaction.customId.split('_');
  const sessionId = parts[2];
  const rating = parseInt(parts[3]);

  await interaction.deferReply({ ephemeral: true });

  try {
    // Die Bewertung stammt aus der clientseitig zurückgesendeten customId
    // und wird deshalb vor dem Speichern explizit geprüft.
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      await interaction.editReply({ content: '❌ Ungültige Bewertung. Erlaubt sind nur 1 bis 5 Sterne.' });
      return;
    }

    const entry = pendingVoiceRatings.get(sessionId);

    if (!entry || Date.now() - entry.storedAt >= PENDING_VOICE_RATING_TTL_MS) {
      if (entry) pendingVoiceRatings.delete(sessionId);
      await interaction.editReply({ content: '❌ Diese Rating-Session ist abgelaufen oder ungültig.' });
      return;
    }

    const session = entry.session;

    if (session.userId !== interaction.user.id) {
      await interaction.editReply({ content: '❌ Du kannst nur deine eigenen Support-Sessions bewerten.' });
      return;
    }

    saveVoiceRating(
      session.userId,
      session.username,
      session.supporterId,
      session.supporterUsername,
      rating,
      session.startTime.toISOString()
    );

    pendingVoiceRatings.delete(sessionId);

    const stars = formatStars(rating);
    await setTranscriptRatingFooter(client, entry.transcript, `${stars} (${rating}/5)`);
    const embed = new EmbedBuilder()
      .setColor(FARBE.bernstein)
      .setTitle('✅ Bewertung gespeichert')
      .setDescription(
        `Vielen Dank für dein Feedback!\n\nDu hast **${stars}** (${rating}/5) gegeben.\n\nDein Feedback hilft uns, unseren Support zu verbessern! ✨`
      )
      .setFooter({ text: 'EarthCraft Support' })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });

    try {
      const disabledRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`rate_voice_${sessionId}_disabled`)
          .setLabel(`${stars} Bewertung abgegeben`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true)
      );
      await interaction.message.edit({ components: [disabledRow] });
    } catch (err) {
      console.error('Fehler beim Deaktivieren der Buttons:', err);
    }

    console.log(`⭐ Voice-Support von ${session.supporterUsername} bewertet mit ${rating}/5 von ${session.username}`);
  } catch (error) {
    console.error('Fehler beim Verarbeiten der Voice-Support Bewertung:', error);
    await interaction.editReply({ content: '❌ Fehler beim Speichern der Bewertung.' });
  }
}
