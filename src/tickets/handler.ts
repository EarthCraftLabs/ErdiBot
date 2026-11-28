import {
  ButtonInteraction,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits,
  Guild,
  Client,
  Message,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  TextChannel,
  CategoryChannel,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  ModalSubmitInteraction,
  ChatInputCommandInteraction
} from 'discord.js';
import {
  getDb,
  createTicket,
  getTicket,
  getTicketByChannel,
  updateTicketStatus,
  getNextTicketNumber,
  saveTicketMessage,
  getTicketMessages,
  getTicketRating,
  saveTicketRating,
  setTicketStatsMessage,
  countOpenTicketsByUser,
  getLastTicketCreatedAt
} from '../database';
import { getDebugMode } from '../utils/debug';
import { closeTicket, uploadTicketRating } from './manager';
import { formatTranscriptTimestamp, parseSqliteUtc } from '../utils/format';
import { FARBE, KANAELE, ROLLEN, TICKET_ARTEN, TicketArt } from '../config';

const ADMIN_ROLE_ID = ROLLEN.admin;
const TEAM_ROLE_ID = ROLLEN.team;
// Channel, in dem die Transkript-Nachricht liegt, an der eine spätere Bewertung
// nachgetragen wird (Message-ID steht in tickets.stats_message_id, siehe manager.ts).
const TICKET_LOG_CHANNEL_ID = KANAELE.transkripte;
export const SUPPORT_FOOTER = 'EarthCraft Support';

/** Button-ID im Ticket-Panel → Ticket-Art. */
export const TICKET_BUTTONS: Record<string, TicketArt> = {
  ticket_support: 'Support',
  ticket_feature: 'Feature',
  ticket_bug: 'Bug'
};

// Begrenzung der Ticket-Erstellung gegen Spam: höchstens EIN offenes Ticket pro Nutzer und ein
// Mindestabstand zwischen zwei Tickets. Beides kommt aus der Datenbank und übersteht deshalb
// Bot-Neustarts.
export const MAX_OPEN_TICKETS_PER_USER = 1;
export const MIN_TICKET_INTERVAL_MS = 3 * 60_000;
// Kurzer In-Memory-Schutz nur gegen schnelle Doppelklicks, bevor das Ticket in der DB steht.
const TICKET_CREATE_COOLDOWN_MS = 60_000;

/**
 * Prüft, ob der Nutzer jetzt ein Ticket erstellen darf. Gibt eine Meldung für den Nutzer zurück
 * (ohne Emoji-Präfix) oder `null`, wenn es erlaubt ist.
 */
export function checkTicketLimits(userId: string): string | null {
  const open = countOpenTicketsByUser(userId);
  if (open >= MAX_OPEN_TICKETS_PER_USER) {
    return 'Du hast bereits ein offenes Ticket. Bitte warte, bis es bearbeitet und geschlossen wurde, bevor du ein neues erstellst.';
  }

  const last = getLastTicketCreatedAt(userId);
  if (last) {
    const elapsed = Date.now() - parseSqliteUtc(last).getTime();
    if (elapsed >= 0 && elapsed < MIN_TICKET_INTERVAL_MS) {
      const minutes = Math.ceil((MIN_TICKET_INTERVAL_MS - elapsed) / 60_000);
      return `Bitte warte noch etwa **${minutes} ${minutes === 1 ? 'Minute' : 'Minuten'}**, bevor du ein neues Ticket erstellst.`;
    }
  }
  return null;
}

// userId → Zeitstempel der letzten Ticket-Erstellung (nur im Speicher)
const ticketCreateCooldowns = new Map<string, number>();

// Abgelaufene Einträge entfernen, damit die Map nicht unbegrenzt wächst.
function cleanupTicketCooldowns() {
  const now = Date.now();
  for (const [userId, timestamp] of ticketCreateCooldowns.entries()) {
    if (now - timestamp >= TICKET_CREATE_COOLDOWN_MS) {
      ticketCreateCooldowns.delete(userId);
    }
  }
}

// Zusätzlich zum Aufräumen bei jedem Zugriff: periodischer Cleanup für Nutzer,
// die nie wieder auf einen Ticket-Button klicken.
const ticketCooldownCleanupTimer = setInterval(cleanupTicketCooldowns, TICKET_CREATE_COOLDOWN_MS * 5);
ticketCooldownCleanupTimer.unref?.();

export async function handleTicketButton(interaction: ButtonInteraction) {
  const customId = interaction.customId;

  const category = TICKET_BUTTONS[customId];
  if (!category) return;

  await interaction.deferReply({ ephemeral: true });

  // Wird gesetzt, sobald das Ticket in der DB liegt — ab dann darf der Cooldown
  // nicht mehr zurückgenommen werden, auch wenn danach noch etwas fehlschlägt.
  let created = false;

  try {
    cleanupTicketCooldowns();

    // Cooldown zwischen zwei Ticket-Erstellungen desselben Nutzers
    const lastCreated = ticketCreateCooldowns.get(interaction.user.id);
    if (lastCreated !== undefined) {
      const elapsed = Date.now() - lastCreated;
      if (elapsed < TICKET_CREATE_COOLDOWN_MS) {
        const remainingSeconds = Math.ceil((TICKET_CREATE_COOLDOWN_MS - elapsed) / 1000);
        await interaction.editReply({
          content: `⏳ Bitte warte noch **${remainingSeconds} Sekunden**, bevor du ein neues Ticket erstellst.`
        });
        return;
      }
    }

    // Ein offenes Ticket pro Nutzer + Mindestabstand
    const limitMessage = checkTicketLimits(interaction.user.id);
    if (limitMessage) {
      await interaction.editReply({ content: `❌ ${limitMessage}` });
      return;
    }

    // Cooldown bereits vor dem Erstellen setzen, damit schnelle Doppel-Klicks
    // nicht beide die Prüfung passieren; bei Fehler wird der Eintrag entfernt.
    ticketCreateCooldowns.set(interaction.user.id, Date.now());

    const ticketChannel = await createTicketChannel(interaction.guild!, interaction.user.id, interaction.user.username, category);

    const ticketId = createTicket(ticketChannel.id, interaction.user.id, interaction.user.username, category);
    created = true;

    await sendWelcomeMessage(ticketChannel, interaction.user.id, interaction.user.username, category, ticketId);

    await interaction.editReply({
      content: `✅ Dein Ticket wurde erstellt: ${ticketChannel}`
    });

    console.log(`✅ Ticket ${ticketId} erstellt für ${interaction.user.username} (${category})`);
  } catch (error) {
    // Nur zurücknehmen, wenn wirklich kein Ticket entstanden ist.
    if (!created) ticketCreateCooldowns.delete(interaction.user.id);
    console.error('❌ Fehler beim Erstellen des Tickets:', error);
    await interaction.editReply({
      content: '❌ Fehler beim Erstellen des Tickets. Bitte kontaktiere einen Administrator.'
    });
  }
}

/** Legt den privaten Ticket-Kanal in der Kategorie der Ticket-Art an. */
export async function createTicketChannel(guild: Guild, userId: string, username: string, category: TicketArt): Promise<TextChannel> {
  const ticketNumber = getNextTicketNumber();
  const channelName = `🟡・ticket-${String(ticketNumber).padStart(4, '0')}-${username.toLowerCase().replace(/[^a-z0-9]/g, '')}`;

  const categoryId = TICKET_ARTEN[category]?.kategorie || undefined;

  const botId = guild.members.me?.id || guild.client.user.id;

  // Ensure the team role can see the parent category.
  // Discord hides channels for members who cannot view the parent category,
  // regardless of channel-level permission overwrites.
  if (TEAM_ROLE_ID && categoryId) {
    try {
      const parentCategory = guild.channels.cache.get(categoryId) as CategoryChannel | undefined;
      if (parentCategory) {
        await parentCategory.permissionOverwrites.edit(TEAM_ROLE_ID, {
          ViewChannel: true,
        });
      }
    } catch (err) {
      console.error('Fehler beim Setzen der Kategorie-Rechte für Team-Rolle:', err);
    }
  }

  const channel = await guild.channels.create({
    name: channelName,
    type: ChannelType.GuildText,
    parent: categoryId,
    permissionOverwrites: [
      {
        id: guild.id,
        deny: [PermissionFlagsBits.ViewChannel]
      },
      {
        id: botId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.EmbedLinks,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.ManageChannels
        ]
      },
      {
        id: userId,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ReadMessageHistory,
          PermissionFlagsBits.AttachFiles,
          PermissionFlagsBits.EmbedLinks
        ]
      },
      ...(ADMIN_ROLE_ID
        ? [
            {
              id: ADMIN_ROLE_ID,
              allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ReadMessageHistory,
                PermissionFlagsBits.ManageChannels
              ]
            }
          ]
        : []),
      ...(TEAM_ROLE_ID
        ? [
            {
              id: TEAM_ROLE_ID,
              allow: [
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.ReadMessageHistory,
                PermissionFlagsBits.AttachFiles,
                PermissionFlagsBits.EmbedLinks
              ]
            }
          ]
        : [])
    ]
  });

  return channel as TextChannel;
}

export async function updateChannelStatus(
  channelId: string,
  status: string,
  client: Client,
  claimedByUsername?: string
) {
  try {
    const channel = (await client.channels.fetch(channelId)) as TextChannel;
    if (!channel) return;

    const currentName = channel.name;
    let statusEmoji = '🟡';
    let statusText = 'Offen';
    let statusColor = FARBE.bernstein;

    if (status === 'claimed') {
      statusEmoji = '🔵';
      statusText = 'In Bearbeitung';
      statusColor = FARBE.blau;
    } else if (status === 'closed') {
      statusEmoji = '🔒';
      statusText = 'Geschlossen';
      statusColor = FARBE.grau;
    }

    let nameWithoutEmoji = currentName.replace(/^[🟡🔵🔒・\s]+/, '');
    const newName = `${statusEmoji}・${nameWithoutEmoji}`;

    // Nicht abwarten: Discord erlaubt nur zwei Umbenennungen pro 10 Minuten, discord.js wartet
    // dann bis zu 10 Minuten. Embed, Buttons und alles danach dürfen davon nicht blockiert werden.
    if (currentName !== newName) {
      channel.setName(newName).catch((error) => console.error('Fehler beim Umbenennen des Ticket-Channels:', error));
    }

    updateWelcomeMessageStatus(channel, status, statusEmoji, statusText, statusColor, claimedByUsername).catch(
      console.error
    );
  } catch (error) {
    console.error('Fehler beim Aktualisieren des Channel-Status:', error);
  }
}

async function updateWelcomeMessageStatus(
  channel: TextChannel,
  status: string,
  statusEmoji: string,
  statusText: string,
  statusColor: number,
  claimedByUsername?: string
) {
  try {
    const messages = await channel.messages.fetch({ limit: 15 });
    const sortedMessages = Array.from(messages.values()).sort((a, b) => a.createdTimestamp - b.createdTimestamp);
    const welcomeMessage = sortedMessages.find(
      (msg) => msg.author.bot && msg.embeds.length > 0 && msg.embeds[0].title?.includes('Ticket #')
    );

    if (!welcomeMessage) return;

    const originalEmbed = welcomeMessage.embeds[0];
    const description = originalEmbed.description;
    if (!description) return;

    const updatedDescription = description.replace(/\*\*Status:\*\* .+\n/, `**Status:** ${statusEmoji} ${statusText}\n`);

    const ticketId = extractTicketIdFromTitle(originalEmbed.title || '');
    const updatedEmbed = new EmbedBuilder()
      .setColor(statusColor)
      .setTitle(originalEmbed.title)
      .setDescription(updatedDescription)
      .setFooter({ text: originalEmbed.footer?.text || SUPPORT_FOOTER })
      .setTimestamp(originalEmbed.timestamp ? new Date(originalEmbed.timestamp) : null);

    const updatedButtons = createManagementButtons(ticketId, status, claimedByUsername);

    await welcomeMessage.edit({ embeds: [updatedEmbed], components: updatedButtons });
  } catch (error) {
    console.error('Fehler beim Aktualisieren der Welcome-Message:', error);
  }
}

function extractTicketIdFromTitle(title: string): number {
  const match = title.match(/#(\d+)/);
  return match ? parseInt(match[1]) : 0;
}

export function createManagementButtons(
  ticketId: number,
  status: string,
  claimedByUsername?: string
): ActionRowBuilder<ButtonBuilder>[] {
  const managementRow = new ActionRowBuilder<ButtonBuilder>();

  if (status === 'claimed' && claimedByUsername) {
    managementRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`ticket_claim_${ticketId}`)
        .setLabel(`Übernommen von ${claimedByUsername}`)
        .setEmoji('✅')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true)
    );
  } else {
    managementRow.addComponents(
      new ButtonBuilder()
        .setCustomId(`ticket_claim_${ticketId}`)
        .setLabel('Ticket übernehmen')
        .setEmoji('✋')
        .setStyle(ButtonStyle.Primary)
    );
  }

  managementRow.addComponents(
    new ButtonBuilder()
      .setCustomId(`ticket_close_${ticketId}`)
      .setLabel('Ticket schließen')
      .setEmoji('🔒')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(`ticket_transcript_${ticketId}`)
      .setLabel('Transcript')
      .setEmoji('📄')
      .setStyle(ButtonStyle.Secondary),
    // Nur für das Team; die Antwort ist ephemer (siehe spielerinfo.ts).
    new ButtonBuilder()
      .setCustomId(`ticket_info_${ticketId}`)
      .setLabel('Spielerinfo')
      .setEmoji('🔎')
      .setStyle(ButtonStyle.Secondary)
  );

  return [managementRow];
}

async function sendWelcomeMessage(channel: TextChannel, userId: string, username: string, category: TicketArt, ticketId: number) {
  const art = TICKET_ARTEN[category];

  const hinweis =
    category === 'Bug'
      ? '**Damit wir den Fehler schnell finden:**\n• Was ist passiert, und was hättest du erwartet?\n• Wo und wann (Ort, Uhrzeit, ggf. Koordinaten)?\n• Screenshots oder ein kurzes Video helfen sehr.'
      : category === 'Feature'
        ? '**Erzähl uns von deiner Idee:**\n• Was soll es geben oder sich ändern?\n• Warum würde es EarthCraft besser machen?'
        : '**Beschreib dein Anliegen so genau wie möglich.**\nDein Minecraft-Name und ein Screenshot helfen uns oft weiter.';

  // Der Aufbau (Titel mit „Ticket #“, Zeile „**Status:** …“) muss zu updateWelcomeMessageStatus passen.
  const embed = new EmbedBuilder()
    .setColor(FARBE.bernstein)
    .setTitle(`${art.emoji} Ticket #${String(ticketId).padStart(4, '0')} - ${category}`)
    .setDescription(
      `Willkommen **${username}**!\n\n` +
        `Danke für dein Ticket. Ein Teammitglied meldet sich so schnell wie möglich bei dir.\n\n` +
        `**Kategorie:** ${category}\n` +
        `**Status:** 🟡 Offen\n` +
        `**Ticket-ID:** #${ticketId}\n\n` +
        hinweis
    )
    .setFooter({ text: SUPPORT_FOOTER })
    .setTimestamp();

  await channel.send({
    content: `<@${userId}>`,
    embeds: [embed],
    components: createManagementButtons(ticketId, 'open'),
    allowedMentions: { users: [userId] }
  });

  if (!getDebugMode() && TEAM_ROLE_ID) {
    try {
      await channel.send({
        content: `<@&${TEAM_ROLE_ID}> 📢 Neues **${category}**-Ticket!`,
        allowedMentions: { roles: [TEAM_ROLE_ID] }
      });
    } catch (err) {
      console.error('Fehler beim Team-Ping:', err);
    }
  }
}

export async function handleTicketMessage(message: Message, client: Client) {
  if (message.author.bot) return;
  if (!message.channel.isTextBased() || message.channel.isDMBased()) return;

  const channelName = (message.channel as any).name;
  if (!channelName || !channelName.includes('ticket-')) return;

  try {
    const ticket = getTicketByChannel(message.channel.id);
    if (!ticket) return;

    // Anhänge gehören ins Transkript, sonst fehlen Screenshots später ganz.
    const anhaenge = [...message.attachments.values()].map((a) => `📎 ${a.name}: ${a.url}`);
    const inhalt = [message.content, ...anhaenge].filter(Boolean).join('\n');
    if (!inhalt) return;

    saveTicketMessage(ticket.id, message.author.id, message.author.username, inhalt);
  } catch (error) {
    console.error('Fehler beim Speichern der Ticket-Nachricht:', error);
  }
}

/**
 * Prüft, ob der Aufrufer Admin- oder Team-Rechte besitzt.
 * Fällt bewusst auf `guild.members.fetch` zurück, wenn der Member-Cache leer ist —
 * sonst würden legitime Teammitglieder fälschlich abgewiesen.
 * Nimmt Guild + User-ID statt einer Interaktion, damit die Funktion für Buttons,
 * Modals und Slash-Commands gleichermaßen nutzbar ist.
 */
export async function hasTicketTeamPermission(guild: Guild | null, userId: string): Promise<boolean> {
  if (!guild) return false;

  const member =
    guild.members.cache.get(userId) ??
    (await guild.members.fetch(userId).catch(() => null));

  if (!member) return false;

  return Boolean(
    (ADMIN_ROLE_ID && member.roles.cache.has(ADMIN_ROLE_ID)) ||
      (TEAM_ROLE_ID && member.roles.cache.has(TEAM_ROLE_ID)) ||
      member.permissions.has(PermissionFlagsBits.Administrator)
  );
}

/**
 * Autorisierungs- und Zugehörigkeitsprüfung für Ticket-Aktionen.
 * Die Ticket-ID stammt aus der clientseitig zurückgesendeten customId und darf
 * deshalb nie ungeprüft verwendet werden: Sie muss gültig sein UND zu dem Ticket
 * gehören, in dessen Channel die Interaktion ausgelöst wurde.
 * Gibt die Fehlermeldung zurück oder `null`, wenn die Aktion erlaubt ist.
 */
export async function checkTicketActionAllowed(
  interaction: ButtonInteraction | ModalSubmitInteraction,
  ticketId: number
): Promise<string | null> {
  if (!(await hasTicketTeamPermission(interaction.guild, interaction.user.id))) {
    return '❌ Du hast keine Berechtigung, Tickets zu verwalten.';
  }

  if (!Number.isInteger(ticketId) || ticketId <= 0) {
    return '❌ Ungültige Ticket-ID.';
  }

  const channelTicket = interaction.channelId ? getTicketByChannel(interaction.channelId) : undefined;

  if (!channelTicket) {
    return '❌ Dieser Channel ist kein Ticket.';
  }

  if (channelTicket.id !== ticketId) {
    return '❌ Diese Aktion gehört nicht zu diesem Ticket-Channel.';
  }

  return null;
}

export async function handleTicketManagementButton(interaction: ButtonInteraction, client: Client) {
  const customId = interaction.customId;

  const hasPermission = await hasTicketTeamPermission(interaction.guild, interaction.user.id);

  if (!hasPermission) {
    await interaction.reply({ content: '❌ Du hast keine Berechtigung, Tickets zu verwalten.', ephemeral: true });
    return;
  }

  try {
    if (customId.startsWith('ticket_claim_')) {
      await handleClaimButton(interaction, client);
    } else if (customId.startsWith('ticket_close_')) {
      await handleCloseButton(interaction);
    } else if (customId.startsWith('ticket_transcript_')) {
      await handleTranscriptButton(interaction, client);
    }
  } catch (error) {
    console.error('Fehler beim Verarbeiten des Management-Buttons:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    } else {
      await interaction.reply({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    }
  }
}

async function handleClaimButton(interaction: ButtonInteraction, client: Client) {
  const ticketId = parseInt(interaction.customId.split('_')[2]);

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

  if (ticket.status === 'closed') {
    await interaction.editReply({ content: '❌ Dieses Ticket ist bereits geschlossen.' });
    return;
  }

  if (ticket.status === 'claimed') {
    if (ticket.claimed_by === interaction.user.id) {
      updateTicketStatus(ticketId, 'open');
      await updateChannelStatus(ticket.channel_id, 'open', client);

      const embed = new EmbedBuilder()
        .setColor(FARBE.bernstein)
        .setTitle('🟡 Ticket freigegeben')
        .setDescription(`**${interaction.user.username}** hat dieses Ticket freigegeben.`)
        .setTimestamp();

      await (interaction.channel as TextChannel).send({ embeds: [embed] });
      await interaction.editReply({ content: '✅ Du hast das Ticket freigegeben.' });
    } else {
      await interaction.editReply({
        content: `❌ Dieses Ticket wurde bereits von **${ticket.claimed_by_username}** übernommen.`
      });
    }
    return;
  }

  updateTicketStatus(ticketId, 'claimed', interaction.user.id, interaction.user.username);
  await updateChannelStatus(ticket.channel_id, 'claimed', client, interaction.user.username);

  const embed = new EmbedBuilder()
    .setColor(FARBE.blau)
    .setTitle('🔵 Ticket übernommen')
    .setDescription(`**${interaction.user.username}** hat dieses Ticket übernommen.`)
    .setTimestamp();

  await (interaction.channel as TextChannel).send({ embeds: [embed] });
  await interaction.editReply({ content: '✅ Du hast das Ticket übernommen.' });
}

async function handleCloseButton(interaction: ButtonInteraction) {
  const ticketId = interaction.customId.split('_')[2];

  const modal = new ModalBuilder()
    .setCustomId(`ticket_close_modal_${ticketId}`)
    .setTitle('Ticket schließen');

  const reasonInput = new TextInputBuilder()
    .setCustomId('close_reason')
    .setLabel('Grund (Optional)')
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(false)
    // Discord erlaubt bis zu 4000 Zeichen — das sprengt die Embed-Limits beim Schließen
    .setMaxLength(500);

  modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput));
  await interaction.showModal(modal);
}

export async function handleCloseModal(interaction: ModalSubmitInteraction, client: Client) {
  const ticketId = parseInt(interaction.customId.split('_')[3]);
  const reason = interaction.fields.getTextInputValue('close_reason');

  await interaction.deferReply({ ephemeral: true });

  // Modal-Submits laufen nicht über handleTicketManagementButton — die Prüfung
  // muss hier eigenständig erfolgen.
  const denyReason = await checkTicketActionAllowed(interaction, ticketId);
  if (denyReason) {
    await interaction.editReply({ content: denyReason });
    return;
  }

  const success = await closeTicket(ticketId, client, interaction.user.username, reason || undefined);

  if (success) {
    await interaction.editReply({ content: '✅ Ticket wird geschlossen...' });
  } else {
    await interaction.editReply({ content: '❌ Fehler beim Schließen des Tickets.' });
  }
}

/**
 * Baut den Transkript-Text eines Tickets als Klartext.
 * Wird sowohl vom manuellen "Transcript"-Button als auch beim automatischen
 * Posten ins Transkript-Channel (manager.ts) verwendet.
 */
export function buildTranscriptText(ticket: any, messages: any[]): string {
  const ticketId = ticket.id;

  let transcript = `═══════════════════════════════════════\n`;
  transcript += `🎫 TICKET TRANSCRIPT #${String(ticketId).padStart(4, '0')}\n`;
  transcript += `═══════════════════════════════════════\n\n`;
  transcript += `📋 Ticket-Informationen:\n`;
  transcript += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n`;
  transcript += `• Ticket-ID: #${ticketId}\n`;
  transcript += `• Erstellt von: ${ticket.username} (${ticket.user_id})\n`;
  transcript += `• Kategorie: ${ticket.category}\n`;
  transcript += `• Status: ${ticket.status}\n`;
  // ticket.created_at/claimed_at/closed_at kommen als roher SQLite-UTC-Zeitstempel aus der DB
  // (siehe database.ts: `datetime('now')`) - formatTranscriptTimestamp rechnet nach
  // Berliner Ortszeit um, seit dem Zeitzonen-Befund vom 27.09.2026.
  transcript += `• Erstellt am: ${formatTranscriptTimestamp(ticket.created_at)}\n`;
  if (ticket.claimed_by_username) {
    transcript += `• Übernommen von: ${ticket.claimed_by_username}\n`;
    transcript += `• Übernommen am: ${formatTranscriptTimestamp(ticket.claimed_at)}\n`;
  }
  if (ticket.status === 'closed') {
    transcript += `• Geschlossen am: ${formatTranscriptTimestamp(ticket.closed_at)}\n`;
  }
  transcript += `\n`;

  if (messages.length > 0) {
    transcript += `💬 Nachrichten-Verlauf:\n`;
    transcript += `━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    messages.forEach((msg: any) => {
      transcript += `[${formatTranscriptTimestamp(msg.created_at)}] ${msg.author_username}:\n${msg.content}\n\n`;
    });
  }

  transcript += `═══════════════════════════════════════\n`;
  transcript += `EarthCraft Support · earthcraft.live\n`;
  transcript += `═══════════════════════════════════════`;

  return transcript;
}

export function transcriptFileName(ticketId: number): string {
  return `ticket-${String(ticketId).padStart(4, '0')}-transcript.txt`;
}

async function handleTranscriptButton(interaction: ButtonInteraction, client: Client) {
  const ticketId = parseInt(interaction.customId.split('_')[2]);

  await interaction.deferReply({ ephemeral: true });

  try {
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

    const transcript = buildTranscriptText(ticket, getTicketMessages(ticketId));
    const buffer = Buffer.from(transcript, 'utf-8');
    await interaction.editReply({
      content: '✅ Transcript erstellt!',
      files: [{ attachment: buffer, name: transcriptFileName(ticketId) }]
    });
  } catch (error) {
    console.error('Fehler beim Erstellen des Transcripts:', error);
    await interaction.editReply({ content: '❌ Fehler beim Erstellen des Transcripts.' });
  }
}

export async function handleRatingButton(interaction: ButtonInteraction, client: Client) {
  const parts = interaction.customId.split('_');
  const ticketId = parseInt(parts[2]);
  const rating = parseInt(parts[3]);

  await interaction.deferReply({ ephemeral: true });

  try {
    // Ticket-ID und Bewertung stammen aus der clientseitig zurückgesendeten customId
    // und werden deshalb vor dem Speichern explizit geprüft.
    if (!Number.isInteger(ticketId) || ticketId <= 0) {
      await interaction.editReply({ content: '❌ Ungültige Ticket-ID.' });
      return;
    }

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      await interaction.editReply({ content: '❌ Ungültige Bewertung. Erlaubt sind nur 1 bis 5 Sterne.' });
      return;
    }

    const ticket = getTicket(ticketId);

    if (!ticket) {
      await interaction.editReply({ content: '❌ Ticket nicht gefunden.' });
      return;
    }

    if (ticket.user_id !== interaction.user.id) {
      await interaction.editReply({ content: '❌ Du kannst nur deine eigenen Tickets bewerten.' });
      return;
    }

    if (ticket.claimed_by && ticket.claimed_by === interaction.user.id) {
      await interaction.editReply({ content: '❌ Du kannst dein eigenes Ticket nicht bewerten.' });
      return;
    }

    const existingRating = getTicketRating(ticketId);
    if (existingRating) {
      await interaction.editReply({ content: '❌ Du hast dieses Ticket bereits bewertet.' });
      return;
    }

    saveTicketRating(ticketId, interaction.user.id, rating);
    // Das Website-Transkript entstand schon beim Schließen – Bewertung dort nachtragen.
    uploadTicketRating(ticketId, rating).catch(console.error);

    const stars = '⭐'.repeat(rating);
    const embed = new EmbedBuilder()
      .setColor(FARBE.bernstein)
      .setTitle('✅ Bewertung gespeichert')
      .setDescription(`Vielen Dank für dein Feedback!\n\nDu hast **${stars}** (${rating}/5) gegeben.\n\nDein Feedback hilft uns, unseren Support zu verbessern! ✨`)
      .setFooter({ text: SUPPORT_FOOTER })
      .setTimestamp();

    await interaction.editReply({ embeds: [embed] });

    try {
      const disabledRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`rate_ticket_${ticketId}_disabled`)
          .setLabel(`${stars} Bewertung abgegeben`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(true)
      );
      await interaction.message.edit({ components: [disabledRow] });
    } catch (err) {
      console.error('Fehler beim Deaktivieren der Buttons:', err);
    }

    // Bewertung an der Transkript-Nachricht nachtragen (stats_message_id)
    if (ticket.stats_message_id && TICKET_LOG_CHANNEL_ID) {
      try {
        const statsChannel = (await client.channels.fetch(TICKET_LOG_CHANNEL_ID)) as TextChannel;
        if (statsChannel) {
          const statsMessage = await statsChannel.messages.fetch(ticket.stats_message_id);
          if (statsMessage && statsMessage.embeds.length > 0) {
            const updatedEmbed = EmbedBuilder.from(statsMessage.embeds[0]).addFields({
              name: 'Bewertung',
              value: `${stars} (${rating}/5)`,
              inline: true
            });
            updatedEmbed.setFooter({ text: 'Bewertet' });
            await statsMessage.edit({ embeds: [updatedEmbed] });
          }
        }
      } catch (err) {
        console.error('Fehler beim Nachtragen der Bewertung an der Transkript-Nachricht:', err);
      }
    }

    console.log(`⭐ Ticket ${ticketId} bewertet mit ${rating}/5 von ${interaction.user.username}`);
  } catch (error) {
    console.error('Fehler beim Verarbeiten der Bewertung:', error);
    await interaction.editReply({ content: '❌ Fehler beim Speichern der Bewertung.' });
  }
}

// ─── Close Request ────────────────────────────────────────────────────────────

export async function handleTicketCloseRequest(interaction: ChatInputCommandInteraction, client: Client) {
  if (!interaction.guild) {
    await interaction.reply({ content: '❌ Nur in einem Server verwendbar.', ephemeral: true });
    return;
  }

  const hasPermission = await hasTicketTeamPermission(interaction.guild, interaction.user.id);

  if (!hasPermission) {
    await interaction.reply({ content: '❌ Du hast keine Berechtigung für diesen Command.', ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  try {
    const ticket = getTicketByChannel(interaction.channelId);

    if (!ticket) {
      await interaction.editReply({ content: '❌ Dieser Channel ist kein Ticket.' });
      return;
    }

    if (ticket.status === 'closed') {
      await interaction.editReply({ content: '❌ Dieses Ticket ist bereits geschlossen.' });
      return;
    }

    const channel = interaction.channel as TextChannel;

    const embed = new EmbedBuilder()
      .setColor(FARBE.bernstein)
      .setTitle('🔒 Ticket schließen?')
      .setDescription(
        `<@${ticket.user_id}>, das Team möchte dieses Ticket schließen.\n\n` +
        `Bist du mit der Schließung einverstanden?`
      )
      .setFooter({ text: `Angefragt von ${interaction.user.username}` })
      .setTimestamp();

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`ticket_close_request_yes_${ticket.id}`)
        .setLabel('Ja, schließen')
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`ticket_close_request_no_${ticket.id}`)
        .setLabel('Nein, offen lassen')
        .setEmoji('❌')
        .setStyle(ButtonStyle.Danger)
    );

    // Ticket-Ersteller soll die Close-Anfrage sehen — expliziter Ping trotz globalem Mention-Default
    await channel.send({
      content: `<@${ticket.user_id}>`,
      embeds: [embed],
      components: [row],
      allowedMentions: { users: [ticket.user_id] }
    });
    await interaction.editReply({ content: '✅ Anfrage wurde gesendet.' });

    console.log(`📨 Close-Request für Ticket ${ticket.id} von ${interaction.user.username} gesendet`);
  } catch (error) {
    console.error('Fehler beim Senden des Close-Requests:', error);
    await interaction.editReply({ content: '❌ Fehler beim Senden der Anfrage.' });
  }
}

export async function handleCloseRequestButton(interaction: ButtonInteraction, client: Client) {
  const parts = interaction.customId.split('_');
  // ticket_close_request_yes_<id>  →  parts[3] = yes/no, parts[4] = id
  const decision = parts[3]; // 'yes' oder 'no'
  const ticketId = parseInt(parts[4]);

  if (!ticketId || (decision !== 'yes' && decision !== 'no')) {
    await interaction.reply({ content: '❌ Ungültige Anfrage.', ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });

  try {
    const ticket = getTicket(ticketId);

    if (!ticket) {
      await interaction.editReply({ content: '❌ Ticket nicht gefunden.' });
      return;
    }

    if (ticket.user_id !== interaction.user.id) {
      await interaction.editReply({ content: '❌ Nur der Ticket-Ersteller kann diese Anfrage beantworten.' });
      return;
    }

    if (ticket.status === 'closed') {
      await interaction.editReply({ content: '❌ Dieses Ticket ist bereits geschlossen.' });
      return;
    }

    // Buttons deaktivieren
    await disableCloseRequestButtons(interaction, ticketId, decision);

    if (decision === 'yes') {
      const success = await closeTicket(ticketId, client, interaction.user.username, 'Vom Nutzer bestätigt');
      if (success) {
        await interaction.editReply({ content: '✅ Das Ticket wird jetzt geschlossen.' });
      } else {
        await interaction.editReply({ content: '❌ Fehler beim Schließen des Tickets.' });
      }
      return;
    }

    // decision === 'no'
    const channel = interaction.channel as TextChannel;
    const embed = new EmbedBuilder()
      .setColor(FARBE.koralle)
      .setTitle('❌ Ticket bleibt offen')
      .setDescription(`<@${ticket.user_id}> möchte das Ticket offen lassen.`)
      .setTimestamp();
    await channel?.send({ embeds: [embed] });

    await interaction.editReply({ content: '✅ Das Ticket bleibt offen.' });
  } catch (error) {
    console.error('Fehler beim Verarbeiten des Close-Requests:', error);
    await interaction.editReply({ content: '❌ Ein Fehler ist aufgetreten.' });
  }
}

async function disableCloseRequestButtons(interaction: ButtonInteraction, ticketId: number, decision: string) {
  try {
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`ticket_close_request_yes_${ticketId}`)
        .setLabel('Ja, schließen')
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`ticket_close_request_no_${ticketId}`)
        .setLabel('Nein, offen lassen')
        .setEmoji('❌')
        .setStyle(ButtonStyle.Danger)
        .setDisabled(true)
    );

    const originalEmbed = interaction.message.embeds[0];
    const updatedEmbed = originalEmbed
      ? EmbedBuilder.from(originalEmbed).setFooter({
          text: decision === 'yes' ? 'Bestätigt – Ticket wird geschlossen' : 'Abgelehnt – Ticket bleibt offen'
        })
      : null;

    await interaction.message.edit({
      embeds: updatedEmbed ? [updatedEmbed] : undefined,
      components: [row]
    });
  } catch (error) {
    console.error('Fehler beim Deaktivieren der Close-Request-Buttons:', error);
  }
}
