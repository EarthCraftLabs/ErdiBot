import { ChatInputCommandInteraction, Client, TextChannel, PermissionFlagsBits, EmbedBuilder } from 'discord.js';
import { handleTicketCloseRequest, hasTicketTeamPermission, updateChannelStatus } from '../tickets/handler';
import { ticketPanelPflegen } from '../panels';
import { FARBE, KANAELE } from '../config';
import { getTicketByChannel, updateTicketStatus } from '../database';

export { handleTicketCloseRequest };

export async function handleTicketAssign(interaction: ChatInputCommandInteraction, client: Client) {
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

  const ticket = getTicketByChannel(interaction.channelId);
  if (!ticket) {
    await interaction.editReply({ content: '❌ Dieser Command kann nur in einem Ticket-Channel verwendet werden.' });
    return;
  }

  if (ticket.status === 'closed') {
    await interaction.editReply({ content: '❌ Dieses Ticket ist bereits geschlossen.' });
    return;
  }

  const targetUser = interaction.options.getUser('user', true);

  if (targetUser.bot) {
    await interaction.editReply({ content: '❌ Du kannst ein Ticket nicht einem Bot zuweisen.' });
    return;
  }

  if (ticket.claimed_by === targetUser.id) {
    await interaction.editReply({ content: `❌ Das Ticket ist bereits **${targetUser.username}** zugewiesen.` });
    return;
  }

  const previousClaimant = ticket.claimed_by_username;

  updateTicketStatus(ticket.id, 'claimed', targetUser.id, targetUser.username);
  await updateChannelStatus(ticket.channel_id, 'claimed', client, targetUser.username);

  const description = previousClaimant
    ? `**${interaction.user.username}** hat das Ticket von **${previousClaimant}** an **${targetUser.username}** weitergeleitet.`
    : `**${interaction.user.username}** hat das Ticket **${targetUser.username}** zugewiesen.`;

  const embed = new EmbedBuilder()
    .setColor(FARBE.blau)
    .setTitle('🔄 Ticket weitergeleitet')
    .setDescription(description)
    .setTimestamp();

  await (interaction.channel as TextChannel).send({ embeds: [embed] });
  await interaction.editReply({ content: `✅ Ticket wurde **${targetUser.username}** zugewiesen.` });
}

export async function handleTicketSetup(interaction: ChatInputCommandInteraction) {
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
    const aufraeumen = interaction.options.getBoolean('aufraeumen') ?? false;
    const ergebnis = await ticketPanelPflegen(interaction.client, aufraeumen);
    await interaction.editReply({
      content:
        `✅ Ticket-Panel ${ergebnis.aktion} in <#${KANAELE.ticketPanel}>` +
        (ergebnis.geloescht ? ` (${ergebnis.geloescht} alte Nachricht(en) gelöscht).` : '.')
    });
  } catch (error) {
    console.error('Fehler beim Erstellen des Ticket-Panels:', error);
    await interaction.editReply({ content: '❌ Fehler beim Erstellen des Ticket-Panels.' });
  }
}
