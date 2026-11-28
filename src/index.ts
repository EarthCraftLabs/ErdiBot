import { Client, GatewayIntentBits, Interaction, Partials } from 'discord.js';
import { GUILD_ID, TOKEN } from './config';
import { getDb, getTicketByChannel, updateTicketStatus } from './database';
import { BEFEHLE } from './commands/definitionen';
import { handleInfo, handleRollen } from './commands/admin';
import { handleTicketSetup, handleTicketCloseRequest, handleTicketAssign } from './commands/ticket';
import { handleRatingStats } from './commands/rating';
import { handleVcName, handleVcLock, handleVcOwner, handleVcPassword, handleVcJoin, handleVcKick } from './commands/vc-commands';
import {
  TICKET_BUTTONS,
  handleTicketButton,
  handleTicketMessage,
  handleTicketManagementButton,
  handleRatingButton,
  handleCloseModal,
  handleCloseRequestButton
} from './tickets/handler';
import { handleSpielerInfoButton, handleSpielerInfoModal } from './tickets/spielerinfo';
import { handleVoiceRatingButton } from './ratings/manager';
import {
  handleSupportWaitingRoom,
  cleanupVoiceConnections,
  handleSupportAcceptButton,
  handleSupportEndButton,
  handleSupportTransferButton,
  handleSupportTransferSelect,
  startMessageCleanupScheduler
} from './support/waiting-room';
import { handleDynamicVoiceChannels, sicherstelleTriggerKanal, uebernehmeBestehendeTalks } from './voice/dynamic-channels';
import { handleRollenButton, istRollenButton } from './roles/notify';
import { handleRegelnAkzeptiert } from './members/regeln';
import { initLogger } from './utils/logger';
import { starteSpielerzahl } from './status/spielerzahl';
import { handleBesprechungsKanal, starteWebsiteSync } from './website/sync';

if (!TOKEN) {
  console.error('❌ DISCORD_BOT_TOKEN ist nicht gesetzt!');
  process.exit(1);
}

getDb();

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildPresences,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.DirectMessages
  ],
  partials: [Partials.Channel, Partials.GuildMember],
  // Sicherheit: standardmäßig keine Mentions auflösen (gegen Mention-Injection über
  // nutzerkontrollierte Texte wie Kanal- oder Anzeigenamen). Pings werden gezielt erlaubt.
  allowedMentions: { parse: [] }
});

client.once('clientReady', async () => {
  console.log(`✅ Eingeloggt als ${client.user?.tag}`);

  const guild = await client.guilds.fetch(GUILD_ID).catch(() => null);
  if (!guild) {
    console.error(`❌ Bot ist nicht auf dem Server ${GUILD_ID} – Funktionen bleiben aus`);
    return;
  }

  // Alle Mitglieder in den Cache: Team-Prüfungen, Regel-Popup (pending) und Voice-Support
  // verlassen sich darauf.
  await guild.members.fetch().catch((e) => console.error('❌ Mitglieder laden:', e));

  try {
    await guild.commands.set(BEFEHLE);
    console.log(`⌨️  ${BEFEHLE.length} Slash-Befehle registriert`);
  } catch (error) {
    console.error('❌ Slash-Befehle registrieren:', error);
  }

  initLogger(client);
  startMessageCleanupScheduler();
  starteSpielerzahl(client);
  starteWebsiteSync(client);
  await sicherstelleTriggerKanal(client).catch((e) => console.error('❌ Erstell-Kanal für eigene Talks:', e));
  await uebernehmeBestehendeTalks(client).catch((e) => console.error('❌ Bestehende Talks übernehmen:', e));

  console.log(`🚀 ErdiBot bereit auf ${guild.name}`);
});

async function fehlerAntwort(interaction: Interaction) {
  if (!interaction.isRepliable()) return;
  const inhalt = { content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true };
  try {
    if (interaction.replied || interaction.deferred) await interaction.followUp(inhalt);
    else await interaction.reply(inhalt);
  } catch {}
}

client.on('interactionCreate', async (interaction) => {
  if (interaction.guildId && interaction.guildId !== GUILD_ID) return;

  try {
    if (interaction.isChatInputCommand()) {
      const sub = interaction.options.getSubcommand(false);
      switch (interaction.commandName) {
        case 'ticket':
          if (sub === 'setup') await handleTicketSetup(interaction);
          else if (sub === 'closerequest') await handleTicketCloseRequest(interaction, client);
          else if (sub === 'assign') await handleTicketAssign(interaction, client);
          break;
        case 'rating':
          if (sub === 'stats') await handleRatingStats(interaction);
          break;
        case 'info':
          await handleInfo(interaction);
          break;
        case 'rollen':
          await handleRollen(interaction);
          break;
        case 'vcname':
          await handleVcName(interaction, client);
          break;
        case 'vclock':
          await handleVcLock(interaction, client);
          break;
        case 'vcowner':
          await handleVcOwner(interaction, client);
          break;
        case 'vcpassword':
          await handleVcPassword(interaction, client);
          break;
        case 'vcjoin':
          await handleVcJoin(interaction, client);
          break;
        case 'vckick':
          await handleVcKick(interaction, client);
          break;
      }
      return;
    }

    if (interaction.isButton()) {
      const id = interaction.customId;
      if (TICKET_BUTTONS[id]) await handleTicketButton(interaction);
      // Reihenfolge wichtig: „ticket_close_request_“ beginnt auch mit „ticket_close_“.
      else if (id.startsWith('ticket_close_request_')) await handleCloseRequestButton(interaction, client);
      else if (id.startsWith('ticket_claim_') || id.startsWith('ticket_close_') || id.startsWith('ticket_transcript_'))
        await handleTicketManagementButton(interaction, client);
      else if (id.startsWith('ticket_info_')) await handleSpielerInfoButton(interaction);
      else if (id.startsWith('rate_ticket_')) await handleRatingButton(interaction, client);
      else if (id.startsWith('rate_voice_')) await handleVoiceRatingButton(interaction, client);
      else if (id.startsWith('support_accept_')) await handleSupportAcceptButton(interaction, client);
      else if (id.startsWith('support_end_')) await handleSupportEndButton(interaction, client);
      else if (id.startsWith('support_transfer_')) await handleSupportTransferButton(interaction, client);
      else if (istRollenButton(id)) await handleRollenButton(interaction);
      return;
    }

    if (interaction.isStringSelectMenu()) {
      if (interaction.customId.startsWith('support_transfer_select_')) await handleSupportTransferSelect(interaction, client);
      return;
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId.startsWith('ticket_close_modal_')) await handleCloseModal(interaction, client);
      else if (interaction.customId.startsWith('ticket_info_modal_')) await handleSpielerInfoModal(interaction);
    }
  } catch (error) {
    console.error('❌ Interaktion fehlgeschlagen:', error);
    await fehlerAntwort(interaction);
  }
});

// Nachrichten in Ticket-Kanälen fürs Transkript speichern
client.on('messageCreate', async (message) => {
  if (!message.inGuild() || message.author.bot || message.guildId !== GUILD_ID) return;
  await handleTicketMessage(message, client);
});

client.on('guildMemberUpdate', async (alt, neu) => {
  if (neu.guild.id !== GUILD_ID) return;
  await handleRegelnAkzeptiert(alt, neu);
});

client.on('voiceStateUpdate', async (alt, neu) => {
  if (neu.guild.id !== GUILD_ID) return;
  await handleSupportWaitingRoom(alt, neu, client).catch((e) => console.error('❌ Voice-Support:', e));
  await handleDynamicVoiceChannels(alt, neu, client).catch((e) => console.error('❌ Eigene Talks:', e));
  await handleBesprechungsKanal(alt, neu);
});

// Wird ein Ticket-Kanal von Hand gelöscht, bliebe das Ticket sonst offen und zählte gegen
// das Limit. Hier wird nur der Status korrigiert – kein Transkript.
client.on('channelDelete', async (channel) => {
  try {
    if (channel.isDMBased()) return;
    const ticket = getTicketByChannel(channel.id);
    if (!ticket || ticket.status === 'closed') return;
    updateTicketStatus(ticket.id, 'closed');
    console.log(`🗑️ Ticket-Kanal ${channel.id} gelöscht – Ticket ${ticket.id} geschlossen`);
  } catch (error) {
    console.error('❌ channelDelete:', error);
  }
});

client.on('error', (error) => console.error('Discord-Client-Fehler:', error));
client.on('warn', (warning) => console.warn('Discord-Client-Warnung:', warning));
process.on('unhandledRejection', (grund) => console.error('Unbehandelte Ablehnung:', grund));

async function herunterfahren() {
  console.log('🛑 ErdiBot wird beendet…');
  // Eigene Talks bleiben bestehen und werden beim nächsten Start übernommen.
  await cleanupVoiceConnections(client).catch(() => {});
  client.destroy();
  process.exit(0);
}
process.on('SIGINT', herunterfahren);
process.on('SIGTERM', herunterfahren);

client.login(TOKEN).catch((error) => {
  console.error('❌ Login fehlgeschlagen:', error);
  process.exit(1);
});
