import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageCreateOptions } from 'discord.js';
import { FARBE, KANAELE, MARKE, TICKET_ARTEN, TicketArt } from '../config';

const STIL: Record<TicketArt, ButtonStyle> = {
  Support: ButtonStyle.Success,
  Feature: ButtonStyle.Primary,
  Bug: ButtonStyle.Danger
};

const BUTTON_ID: Record<TicketArt, string> = {
  Support: 'ticket_support',
  Feature: 'ticket_feature',
  Bug: 'ticket_bug'
};

/** Inhalt des Ticket-Panels im Kanal 📂┃Tickets. */
export function ticketPanelNachricht(): MessageCreateOptions {
  const arten = Object.keys(TICKET_ARTEN) as TicketArt[];

  const embed = new EmbedBuilder()
    .setColor(FARBE.marke)
    .setAuthor({ name: 'EarthCraft Support', iconURL: MARKE.logo })
    .setTitle('🎫 Ticket eröffnen')
    .setDescription(
      'Du brauchst Hilfe, hast einen Fehler gefunden oder eine Idee für EarthCraft?\n' +
        'Wähl unten die passende Kategorie. Der Bot legt dir einen **privaten Kanal** an, ' +
        'den nur du und das Team sehen.\n​'
    )
    .addFields(
      ...arten.map((art) => ({
        name: `${TICKET_ARTEN[art].emoji} ${TICKET_ARTEN[art].button}`,
        value: `> ${TICKET_ARTEN[art].text}`,
        inline: false
      })),
      {
        name: '​',
        value:
          '**Gut zu wissen**\n' +
          '• Pro Person ist **ein Ticket** gleichzeitig offen.\n' +
          '• Nenn deinen **Minecraft-Namen** und hänge Screenshots an, das spart Rückfragen.\n' +
          `• Lieber reden? Komm in den <#${KANAELE.supportWarteraum}>, dann holt dich jemand ab.`,
        inline: false
      }
    )
    .setThumbnail(MARKE.logo)
    .setFooter({ text: MARKE.footer });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...arten.map((art) =>
      new ButtonBuilder()
        .setCustomId(BUTTON_ID[art])
        .setLabel(TICKET_ARTEN[art].button)
        .setEmoji(TICKET_ARTEN[art].emoji)
        .setStyle(STIL[art])
    )
  );

  return { embeds: [embed], components: [row] };
}
