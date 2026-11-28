import { ChatInputCommandInteraction, EmbedBuilder } from 'discord.js';
import { getTicketCounts, getTicketRatingStats, getVoiceRatingStats, getTopSupporters } from '../database';
import { hasTicketTeamPermission } from '../tickets/handler';
import { FARBE } from '../config';

export async function handleRatingStats(interaction: ChatInputCommandInteraction) {
  // Bewertungsstatistiken sind interne Team-Daten (Leistungsbewertung einzelner
  // Supporter) — nur Admin- oder Team-Rolle, und ausschließlich ephemer.
  if (!interaction.guild) {
    await interaction.reply({ content: '❌ Dieser Command kann nur in einem Server verwendet werden.', ephemeral: true });
    return;
  }

  const hasPermission = await hasTicketTeamPermission(interaction.guild, interaction.user.id);

  if (!hasPermission) {
    await interaction.reply({ content: '❌ Du hast keine Berechtigung für diesen Command.', ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  try {
    const targetUser = interaction.options.getUser('user');
    const userId = targetUser?.id;

    const ticketStats = getTicketRatingStats(userId);
    const voiceStats = getVoiceRatingStats(userId);
    const topSupporters = !userId ? getTopSupporters() : [];

    const avgTicket =
      ticketStats?.avg_rating != null
        ? `⭐ ${Number(ticketStats.avg_rating).toFixed(2)} / 5 (${ticketStats.total_ratings} Bewertungen)`
        : 'Keine Bewertungen';

    const avgVoice =
      voiceStats?.avg_rating != null
        ? `⭐ ${Number(voiceStats.avg_rating).toFixed(2)} / 5 (${voiceStats.total_ratings} Bewertungen)`
        : 'Keine Bewertungen';

    const embed = new EmbedBuilder()
      .setColor(FARBE.marke)
      .setTitle(targetUser ? `⭐ Statistiken für ${targetUser.username}` : '⭐ Support-Statistiken')
      .addFields(
        { name: '🎫 Ticket-Bewertung', value: avgTicket, inline: false },
        { name: '🎤 Voice-Support-Bewertung', value: avgVoice, inline: false }
      )
      .setTimestamp()
      .setFooter({ text: 'EarthCraft Support' });

    if (!targetUser) {
      const anzahl = getTicketCounts();
      embed.addFields({ name: '🎫 Tickets', value: `${anzahl.offen} offen · ${anzahl.geschlossen} geschlossen`, inline: false });
    }

    if (topSupporters.length > 0) {
      const topList = topSupporters
        .map(
          (s: any, i: number) =>
            `${i + 1}. **${s.supporter_username}** — ⭐ ${Number(s.avg_rating).toFixed(2)} (${s.total} Bewertungen)`
        )
        .join('\n');

      embed.addFields({ name: '🏆 Top-Supporter (Tickets + Voice)', value: topList, inline: false });
    }

    await interaction.editReply({ embeds: [embed] });
  } catch (error) {
    console.error('Fehler beim Laden der Rating-Stats:', error);
    await interaction.editReply({ content: '❌ Fehler beim Laden der Statistiken.' });
  }
}
