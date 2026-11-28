import {
  VoiceState,
  Client,
  TextChannel,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  EmbedBuilder,
  ButtonInteraction,
  StringSelectMenuInteraction
} from 'discord.js';
import {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus
} from '@discordjs/voice';
import { join } from 'path';
import { existsSync } from 'fs';
import { storePendingVoiceRating, setTranscriptRatingFooter, TRANSCRIPT_FOOTER, TranscriptRef } from '../ratings/manager';
import { getDebugMode, addDebugBanner } from '../utils/debug';
import { FARBE, GUILD_ID, KANAELE, ROLLEN } from '../config';

const SUPPORT_WAITING_ROOM_ID = KANAELE.supportWarteraum;
const NOTIFICATION_CHANNEL_ID = KANAELE.supportMeldungen;
const TEAM_ROLE_ID = ROLLEN.team;
const TRANSCRIPT_CHANNEL_ID = KANAELE.transkripte;
const SUPPORT_ENDED_CHANNEL_ID = KANAELE.supportBeendet;

export const SUPPORT_VOICE_CHANNELS: string[] = KANAELE.supportVoice;

/** Unbeantwortete Support-Anfrage: so lange nach dem Verlassen des Warteraums bleibt sie stehen. */
const SUPPORT_REQUEST_DELETE_MS = 10_000;

// Wartemusik ist optional: Fehlen die Dateien in assets/, bleibt der Bot einfach draußen.
const WAITING_MUSIC_ONLINE_PATH = join(__dirname, '..', '..', 'assets', 'waiting-music.mp3');
const WAITING_MUSIC_OFFLINE_PATH = join(__dirname, '..', '..', 'assets', 'waiting-music-offline.mp3');

function musikDatei(teamOnline: boolean): string | null {
  const bevorzugt = teamOnline ? WAITING_MUSIC_ONLINE_PATH : WAITING_MUSIC_OFFLINE_PATH;
  if (existsSync(bevorzugt)) return bevorzugt;
  const andere = teamOnline ? WAITING_MUSIC_OFFLINE_PATH : WAITING_MUSIC_ONLINE_PATH;
  return existsSync(andere) ? andere : null;
}

// In-Memory State
const activeConnections = new Map<string, any>(); // channelId -> VoiceConnection
const supportMessages = new Map<string, any>(); // userId -> Message
const temporaryChannels = new Set<string>(); // channelIds
const messagesToDelete = new Map<string, { message: any; deleteAt: number }>();

interface SupportSession {
  userId: string;
  username: string;
  supporterId: string;
  supporterUsername: string;
  channelId: string;
  channelName: string;
  startTime: Date;
  transferHistory?: Array<{ from: string; to: string; timestamp: Date }>;
}

const activeSupportSessions = new Map<string, SupportSession>(); // userId -> SupportSession

function log(message: string) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

function hasTeamRole(member: any): boolean {
  return member?.roles?.cache?.has(TEAM_ROLE_ID) ?? false;
}

// Nur konfigurierte Support-Voice-Channels bzw. selbst erstellte Temp-Channels sind gültig
function isManagedSupportChannel(channelId: string): boolean {
  if (!channelId) return false;
  return SUPPORT_VOICE_CHANNELS.includes(channelId) || temporaryChannels.has(channelId);
}

function isTeamMemberOnline(client: Client): boolean {
  const guild = client.guilds.cache.get(GUILD_ID);
  if (!guild) return false;
  return guild.members.cache.some((member) => {
    if (!hasTeamRole(member) || member.user.bot) return false;
    const status = member.presence?.status;
    return status === 'online' || status === 'idle' || status === 'dnd';
  });
}

export function startMessageCleanupScheduler() {
  setInterval(async () => {
    const now = Date.now();
    const toRemove: string[] = [];

    for (const [msgId, data] of messagesToDelete.entries()) {
      if (now >= data.deleteAt) {
        try {
          await data.message.delete();
          log(`✅ Support-Message ${msgId} nach 12h gelöscht`);
        } catch {
          // bereits gelöscht
        }
        toRemove.push(msgId);
      }
    }

    for (const id of toRemove) messagesToDelete.delete(id);
  }, 30 * 60 * 1000);

  log('🕐 Message-Cleanup-Scheduler gestartet');
}

async function notifyTeam(client: Client, username: string, userId: string) {
  try {
    const notificationChannel = (await client.channels.fetch(NOTIFICATION_CHANNEL_ID)) as TextChannel;
    if (!notificationChannel?.isTextBased()) return;

    const debugMode = getDebugMode();

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`support_accept_${userId}`)
        .setLabel('Übernehmen')
        .setEmoji('✋')
        .setStyle(ButtonStyle.Success)
    );

    const embed = new EmbedBuilder()
      .setColor(FARBE.bernstein)
      .setTitle('🔔 Neue Support-Anfrage')
      .setDescription(
        `Ein Mitglied wartet im **Support-Warteraum** und benötigt Unterstützung!\n\n` +
          `👤 **User:** ${debugMode ? `@${userId}` : `<@${userId}>`}\n` +
          `📋 **Username:** ${username}\n` +
          `🕐 **Zeit:** ${new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin' })}`
      )
      .setFooter({ text: 'Klicke auf "Übernehmen", um die Anfrage anzunehmen' })
      .setTimestamp();

    const message = await notificationChannel.send({
      content: debugMode ? addDebugBanner('Team (Debug-Mode)') : `<@&${TEAM_ROLE_ID}>`,
      embeds: [embed],
      allowedMentions: debugMode ? { parse: [] } : { roles: [TEAM_ROLE_ID] },
      components: [row]
    });

    supportMessages.set(userId, message);
    log(`✅ Team-Benachrichtigung gesendet für ${username}`);
  } catch (error) {
    console.error('❌ Fehler beim Team-Notify:', error);
  }
}

async function playWaitingMusic(client: Client, channelId: string) {
  try {
    if (activeConnections.has(channelId)) return;

    const guild = client.guilds.cache.get(GUILD_ID);
    if (!guild) return;

    const teamOnline = isTeamMemberOnline(client);
    const musicPath = musikDatei(teamOnline);
    if (!musicPath) return;
    log(`🎵 Wartemusik: ${teamOnline ? 'Team online' : 'Team offline'}`);

    const connection = joinVoiceChannel({
      channelId,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator as any,
      selfDeaf: false,
      selfMute: false
    } as any);

    activeConnections.set(channelId, connection);

    const player = createAudioPlayer();

    function playTrack() {
      const resource = createAudioResource(musicPath, { inlineVolume: true });
      resource.volume?.setVolume(0.3);
      player.play(resource);
    }

    connection.subscribe(player);
    player.on(AudioPlayerStatus.Idle, playTrack);
    player.on('error', (e) => console.error('❌ Audio Player Fehler:', e));
    connection.on('error', (e) => console.error('❌ Voice Connection Fehler:', e));

    connection.on(VoiceConnectionStatus.Ready, () => {
      log('🎵 Wartemusik wird abgespielt');
      playTrack();
    });

    connection.on(VoiceConnectionStatus.Disconnected, () => {
      try { connection.destroy(); } catch {}
      activeConnections.delete(channelId);
    });
  } catch (error) {
    console.error('❌ Fehler beim Abspielen der Wartemusik:', error);
  }
}

async function stopWaitingMusic(channelId: string) {
  const connection = activeConnections.get(channelId);
  if (connection) {
    try {
      connection.destroy();
    } catch {}
    activeConnections.delete(channelId);
    log('🔇 Bot hat den Voice Channel verlassen');
  }
}

async function hasNonTeamMembersInChannel(client: Client, channelId: string): Promise<boolean> {
  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isVoiceBased()) return false;
    return channel.members.some((m) => !m.user.bot && !hasTeamRole(m));
  } catch {
    return false;
  }
}

async function findEmptySupportChannel(client: Client): Promise<{ channelId: string; index: number } | null> {
  for (let i = 0; i < SUPPORT_VOICE_CHANNELS.length; i++) {
    const channelId = SUPPORT_VOICE_CHANNELS[i];
    try {
      const channel = await client.channels.fetch(channelId);
      if (channel?.isVoiceBased() && channel.members.size === 0) {
        return { channelId, index: i };
      }
    } catch {}
  }
  return null;
}

async function findTeamMemberSupportChannel(client: Client, teamMemberId: string): Promise<{ channelId: string; index: number } | null> {
  for (let i = 0; i < SUPPORT_VOICE_CHANNELS.length; i++) {
    const channelId = SUPPORT_VOICE_CHANNELS[i];
    try {
      const channel = await client.channels.fetch(channelId);
      if (channel?.isVoiceBased() && channel.members.has(teamMemberId)) {
        return { channelId, index: i };
      }
    } catch {}
  }
  return null;
}

async function createTemporarySupportChannel(client: Client, guild: any): Promise<{ channelId: string; index: number } | null> {
  try {
    const referenceChannel = await client.channels.fetch(SUPPORT_VOICE_CHANNELS[0]);
    if (!referenceChannel?.isVoiceBased()) return null;

    const newChannel = await guild.channels.create({
      name: '🎧│Temp-Support',
      type: 2,
      parent: referenceChannel.parentId,
      userLimit: 10
    });

    temporaryChannels.add(newChannel.id);
    log(`🆕 Temporärer Support-Channel erstellt: ${newChannel.id}`);
    return { channelId: newChannel.id, index: -1 };
  } catch (error) {
    console.error('❌ Fehler beim Erstellen des Temp-Channels:', error);
    return null;
  }
}

async function deleteTemporarySupportChannel(client: Client, channelId: string) {
  if (!temporaryChannels.has(channelId)) return;

  try {
    const channel = await client.channels.fetch(channelId);
    if (channel?.isVoiceBased() && channel.members.size === 0) {
      const conn = activeConnections.get(channelId);
      if (conn) {
        conn.destroy();
        activeConnections.delete(channelId);
      }
      await channel.delete();
      temporaryChannels.delete(channelId);
      log(`🗑️ Temporärer Channel gelöscht: ${channelId}`);
    }
  } catch (error) {
    console.error('❌ Fehler beim Löschen des Temp-Channels:', error);
  }
}

async function createSupportTranscript(client: Client, session: SupportSession): Promise<TranscriptRef | null> {
  if (!TRANSCRIPT_CHANNEL_ID) return null;

  try {
    const transcriptChannel = (await client.channels.fetch(TRANSCRIPT_CHANNEL_ID)) as TextChannel;
    if (!transcriptChannel?.isTextBased()) return null;

    const endTime = new Date();
    const durationMs = endTime.getTime() - session.startTime.getTime();
    const minutes = Math.floor(durationMs / 60000);
    const seconds = Math.floor((durationMs % 60000) / 1000);

    const embed = new EmbedBuilder()
      .setColor(FARBE.blau)
      .setTitle('📋 Support-Transkript')
      .setDescription('Ein Support-Fall wurde abgeschlossen.')
      .addFields(
        { name: '👤 User', value: `<@${session.userId}>\n\`${session.username}\``, inline: true },
        { name: '🛡️ Supporter', value: `<@${session.supporterId}>\n\`${session.supporterUsername}\``, inline: true },
        { name: '📍 Channel', value: session.channelName, inline: true },
        {
          name: '🕐 Startzeit',
          value: session.startTime.toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }),
          inline: true
        },
        {
          name: '🏁 Endzeit',
          value: endTime.toLocaleString('de-DE', { timeZone: 'Europe/Berlin' }),
          inline: true
        },
        { name: '⏱️ Dauer', value: `${minutes}min ${seconds}s`, inline: true }
      )
      .setTimestamp()
      .setFooter({ text: `${TRANSCRIPT_FOOTER} • Bewertung: ausstehend` });

    if (session.transferHistory && session.transferHistory.length > 0) {
      const transferText = session.transferHistory
        .map((t) => `• ${t.from} → ${t.to} (${t.timestamp.toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' })})`)
        .join('\n');
      embed.addFields({ name: '🔄 Übergabe-Verlauf', value: transferText, inline: false });
    }

    const message = await transcriptChannel.send({ embeds: [embed] });
    log(`📋 Support-Transkript erstellt für ${session.username}`);
    return { channelId: transcriptChannel.id, messageId: message.id };
  } catch (error) {
    console.error('❌ Fehler beim Erstellen des Transkripts:', error);
    return null;
  }
}

async function sendVoiceRatingRequest(client: Client, session: SupportSession, transcript: TranscriptRef | null) {
  try {
    const user = await client.users.fetch(session.userId);
    const sessionId = session.startTime.getTime().toString();

    const embed = new EmbedBuilder()
      .setColor(FARBE.bernstein)
      .setTitle('⭐ Bewerte den Voice-Support')
      .setDescription(
        `Dein Voice-Support wurde beendet.\n\n` +
          `Wie zufrieden warst du mit dem Support von **${session.supporterUsername}**?\n` +
          `Bitte bewerte von 1 (sehr unzufrieden) bis 5 (sehr zufrieden).`
      )
      .setFooter({ text: 'EarthCraft Support • Dein Feedback hilft uns!' })
      .setTimestamp();

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`rate_voice_${sessionId}_1`).setLabel('1 ⭐').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`rate_voice_${sessionId}_2`).setLabel('2 ⭐').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId(`rate_voice_${sessionId}_3`).setLabel('3 ⭐').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`rate_voice_${sessionId}_4`).setLabel('4 ⭐').setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId(`rate_voice_${sessionId}_5`).setLabel('5 ⭐').setStyle(ButtonStyle.Success)
    );

    await user.send({ embeds: [embed], components: [row] });
    storePendingVoiceRating(sessionId, session, transcript);
    log(`📨 Voice-Support Rating-Anfrage an ${session.username} gesendet`);
  } catch (error) {
    console.error('❌ Fehler beim Senden der Voice-Rating-Anfrage:', error);
    // Meist hat der Spieler DMs vom Server abgeschaltet - dann bleibt „ausstehend" für immer stehen.
    await setTranscriptRatingFooter(client, transcript, 'nicht angefragt (DM nicht zustellbar)');
  }
}

export async function handleSupportWaitingRoom(oldState: VoiceState, newState: VoiceState, client: Client) {
  // Debug: Jeden Voice-State-Update loggen
  if (newState.member && !newState.member.user.bot) {
    log(`🔊 VoiceState: ${newState.member.user.username} | alt=${oldState.channelId ?? 'null'} → neu=${newState.channelId ?? 'null'} | Warteraum=${SUPPORT_WAITING_ROOM_ID}`);
  }

  // User betritt Warteraum
  if (newState.channelId === SUPPORT_WAITING_ROOM_ID && oldState.channelId !== SUPPORT_WAITING_ROOM_ID) {
    const member = newState.member;
    if (!member || member.user.bot) return;
    if (hasTeamRole(member)) {
      log(`ℹ️ Team-Mitglied ${member.user.username} betrat Warteraum – keine Benachrichtigung`);
      return;
    }

    log(`📢 ${member.user.username} hat den Support-Warteraum betreten`);
    const teamOnline = isTeamMemberOnline(client);
    if (teamOnline) {
      await notifyTeam(client, member.user.username, member.user.id);
    } else {
      log(`ℹ️ Kein Team-Mitglied online – kein Ping gesendet für ${member.user.username}`);
    }
    await playWaitingMusic(client, SUPPORT_WAITING_ROOM_ID);
  }

  // User verlässt Warteraum
  if (oldState.channelId === SUPPORT_WAITING_ROOM_ID && newState.channelId !== SUPPORT_WAITING_ROOM_ID) {
    const member = oldState.member;
    if (!member || member.user.bot) return;

    log(`📤 ${member.user.username} hat den Warteraum verlassen`);

    const supportMessage = supportMessages.get(member.user.id);
    if (supportMessage) {
      try {
        const currentEmbed = supportMessage.embeds[0];
        const alreadyAccepted = currentEmbed?.description?.includes('✅ Angenommen von');

        if (!alreadyAccepted && currentEmbed) {
          // Niemand hat übernommen und der User ist weg: Anfrage nach 10 Sekunden löschen.
          // Der Timer steht vor dem Bearbeiten, damit die Nachricht auch dann verschwindet,
          // wenn das Bearbeiten scheitert.
          setTimeout(async () => {
            try {
              await supportMessage.delete();
            } catch {}
          }, SUPPORT_REQUEST_DELETE_MS);

          const disabledRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId('disabled_left')
              .setLabel('Übernehmen')
              .setEmoji('✋')
              .setStyle(ButtonStyle.Secondary)
              .setDisabled(true)
          );

          const updatedEmbed = EmbedBuilder.from(currentEmbed)
            .setColor(FARBE.grau)
            .setDescription(
              currentEmbed.description +
                `\n\n❌ **User hat den Support-Warteraum verlassen**\n-# Wird in ${SUPPORT_REQUEST_DELETE_MS / 1000} Sekunden gelöscht.`
            );

          await supportMessage.edit({ embeds: [updatedEmbed], components: [disabledRow] });
        }
      } catch (error) {
        console.error('❌ Fehler beim Aktualisieren der Support-Nachricht:', error);
      }

      supportMessages.delete(member.user.id);
    }

    const hasOtherUsers = await hasNonTeamMembersInChannel(client, SUPPORT_WAITING_ROOM_ID);
    if (!hasOtherUsers) {
      await stopWaitingMusic(SUPPORT_WAITING_ROOM_ID);
    }
  }

  // Temporärer Channel leer → löschen
  if (oldState.channelId && temporaryChannels.has(oldState.channelId)) {
    setTimeout(async () => {
      try {
        const channel = await client.channels.fetch(oldState.channelId!);
        if (channel?.isVoiceBased() && channel.members.size === 0) {
          await deleteTemporarySupportChannel(client, oldState.channelId!);
        }
      } catch {}
    }, 2000);
  }
}

export async function cleanupVoiceConnections(client?: Client) {
  for (const [channelId, connection] of activeConnections.entries()) {
    try {
      connection.destroy();
      log(`🔇 Voice Connection in ${channelId} geschlossen`);
    } catch {}
  }
  activeConnections.clear();

  if (client && temporaryChannels.size > 0) {
    await Promise.all(
      Array.from(temporaryChannels).map(async (channelId) => {
        try {
          const channel = await client.channels.fetch(channelId);
          if (channel) await (channel as any).delete();
        } catch {}
      })
    );
    temporaryChannels.clear();
  }
}

export async function handleSupportAcceptButton(interaction: any, client: Client) {
  try {
    const member = interaction.guild?.members.cache.get(interaction.user.id);
    if (!hasTeamRole(member)) {
      await interaction.reply({ content: '❌ Du hast keine Berechtigung, Support-Anfragen anzunehmen.', ephemeral: true });
      return;
    }

    const userId = interaction.customId.split('_')[2];

    await interaction.deferReply({ ephemeral: true });

    let supportChannel = await findTeamMemberSupportChannel(client, interaction.user.id);
    let shouldMoveTeamMember = false;

    if (!supportChannel) {
      supportChannel = await findEmptySupportChannel(client);
      shouldMoveTeamMember = true;

      if (!supportChannel) {
        supportChannel = await createTemporarySupportChannel(client, interaction.guild);
        if (!supportChannel) {
          await interaction.editReply({ content: '❌ Kein freier Support-Channel verfügbar.' });
          return;
        }
      }
    }

    const targetChannelId = supportChannel.channelId;
    const channelIndex = supportChannel.index;
    const channelName = channelIndex === -1 ? 'Temp-Support' : `Support-Channel ${channelIndex + 1}`;

    const waitingRoom = await client.channels.fetch(SUPPORT_WAITING_ROOM_ID);
    if (!waitingRoom?.isVoiceBased()) {
      await interaction.editReply({ content: '❌ Warteraum-Channel nicht gefunden.' });
      return;
    }

    const userMember = waitingRoom.members.get(userId);
    if (!userMember) {
      await interaction.editReply({ content: '❌ User ist nicht mehr im Warteraum.' });
      return;
    }

    supportMessages.delete(userId);

    try {
      await userMember.voice.setChannel(targetChannelId);
      log(`✅ ${userMember.user.username} → ${channelName}`);

      if (shouldMoveTeamMember) {
        const teamMember = interaction.guild?.members.cache.get(interaction.user.id);
        if (teamMember?.voice.channelId) {
          try {
            await teamMember.voice.setChannel(targetChannelId);
            log(`✅ Teammitglied ${interaction.user.username} ebenfalls verschoben`);
          } catch {}
        }
      }

      const session: SupportSession = {
        userId: userMember.user.id,
        username: userMember.user.username,
        supporterId: interaction.user.id,
        supporterUsername: interaction.user.username,
        channelId: targetChannelId,
        channelName,
        startTime: new Date(),
        transferHistory: []
      };
      activeSupportSessions.set(userId, session);

      await interaction.editReply({ content: `✅ **${userMember.user.username}** wurde in ${channelName} verschoben.` });

      // Update Embed
      const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`support_end_${userId}_${targetChannelId}`)
          .setLabel('Beenden')
          .setEmoji('✅')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`support_transfer_${userId}_${targetChannelId}`)
          .setLabel('Übergeben')
          .setEmoji('🔄')
          .setStyle(ButtonStyle.Primary)
      );

      const currentEmbed = interaction.message.embeds[0];
      if (currentEmbed) {
        const updatedEmbed = EmbedBuilder.from(currentEmbed)
          .setColor(FARBE.marke)
          .setDescription(currentEmbed.description + `\n\n✅ **Angenommen von ${interaction.user.username}** → ${channelName}`);

        const debugMode = getDebugMode();
        await interaction.message.edit({
          content: debugMode ? addDebugBanner('Team (Debug-Mode)') : interaction.message.content,
          embeds: [updatedEmbed],
          components: [actionRow]
        });
      }
    } catch (error) {
      console.error('❌ Fehler beim Verschieben:', error);
      await interaction.editReply({ content: '❌ Fehler beim Verschieben des Users.' });
    }
  } catch (error) {
    console.error('❌ Fehler im Accept-Button:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    } else {
      await interaction.reply({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    }
  }
}

export async function handleSupportEndButton(interaction: any, client: Client) {
  try {
    const member = interaction.guild?.members.cache.get(interaction.user.id);
    if (!hasTeamRole(member)) {
      await interaction.reply({ content: '❌ Du hast keine Berechtigung, Support-Fälle zu beenden.', ephemeral: true });
      return;
    }

    const parts = interaction.customId.split('_');
    const userId = parts[2];
    const channelId = parts[3];

    // Channel aus der customId gegen die verwalteten Support-Channels prüfen
    if (!isManagedSupportChannel(channelId)) {
      log(`⚠️ End-Button mit ungültigem Channel ${channelId} von ${interaction.user.username} abgelehnt`);
      await interaction.reply({ content: '❌ Ungültiger Support-Channel.', ephemeral: true });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    const supportChannel = await client.channels.fetch(channelId);
    if (!supportChannel?.isVoiceBased()) {
      await interaction.editReply({ content: '❌ Support-Channel nicht gefunden.' });
      return;
    }

    // Nach dem Support in 🛑┃Support Beendet verschieben; geht das nicht, trennen.
    const userMember = supportChannel.members.get(userId);
    if (userMember) {
      try {
        if (SUPPORT_ENDED_CHANNEL_ID) await userMember.voice.setChannel(SUPPORT_ENDED_CHANNEL_ID, 'Support beendet');
        else await userMember.voice.disconnect('Support beendet');
      } catch {
        try {
          await userMember.voice.disconnect('Support beendet');
        } catch {}
      }
    }

    const conn = activeConnections.get(channelId);
    if (conn) {
      conn.destroy();
      activeConnections.delete(channelId);
    }

    if (temporaryChannels.has(channelId)) {
      setTimeout(() => deleteTemporarySupportChannel(client, channelId), 2000);
    }

    const session = activeSupportSessions.get(userId);
    if (session) {
      const transcript = await createSupportTranscript(client, session);
      await sendVoiceRatingRequest(client, session, transcript);
      activeSupportSessions.delete(userId);
    }

    await interaction.editReply({ content: '✅ Support-Fall wurde erfolgreich beendet.' });

    const disabledRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('disabled_end').setLabel('Beenden').setEmoji('✅').setStyle(ButtonStyle.Secondary).setDisabled(true),
      new ButtonBuilder()
        .setCustomId('disabled_transfer')
        .setLabel('Übergeben')
        .setEmoji('🔄')
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true)
    );

    const currentEmbed = interaction.message.embeds[0];
    if (currentEmbed) {
      const updatedEmbed = EmbedBuilder.from(currentEmbed)
        .setColor(FARBE.grau)
        .setDescription(currentEmbed.description + `\n\n🔚 **Beendet von ${interaction.user.username}**`);

      const debugMode = getDebugMode();
      await interaction.message.edit({
        content: debugMode ? addDebugBanner('Team (Debug-Mode)') : interaction.message.content,
        embeds: [updatedEmbed],
        components: [disabledRow]
      });
    }

    const deleteAt = Date.now() + 12 * 60 * 60 * 1000;
    messagesToDelete.set(interaction.message.id, { message: interaction.message, deleteAt });
  } catch (error) {
    console.error('❌ Fehler im End-Button:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    } else {
      await interaction.reply({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    }
  }
}

export async function handleSupportTransferButton(interaction: any, client: Client) {
  try {
    const member = interaction.guild?.members.cache.get(interaction.user.id);
    if (!hasTeamRole(member)) {
      await interaction.reply({ content: '❌ Du hast keine Berechtigung, Support-Fälle zu übergeben.', ephemeral: true });
      return;
    }

    const parts = interaction.customId.split('_');
    const userId = parts[2];
    const channelId = parts[3];

    // Channel aus der customId gegen die verwalteten Support-Channels prüfen
    if (!isManagedSupportChannel(channelId)) {
      log(`⚠️ Transfer-Button mit ungültigem Channel ${channelId} von ${interaction.user.username} abgelehnt`);
      await interaction.reply({ content: '❌ Ungültiger Support-Channel.', ephemeral: true });
      return;
    }

    const supportChannel = await client.channels.fetch(channelId);
    if (!supportChannel?.isVoiceBased()) {
      await interaction.reply({ content: '❌ Support-Channel nicht gefunden.', ephemeral: true });
      return;
    }

    const teamMembers = supportChannel.members.filter(
      (m: any) => m.roles.cache.has(TEAM_ROLE_ID) && !m.user.bot && m.user.id !== interaction.user.id
    );

    if (teamMembers.size === 0) {
      await interaction.reply({
        content: '❌ Keine anderen Team-Mitglieder im Support-Channel verfügbar.',
        ephemeral: true
      });
      return;
    }

    const options = teamMembers.map((m: any) =>
      new StringSelectMenuOptionBuilder()
        .setLabel(m.user.username)
        .setDescription(`Übergeben an ${m.user.username}`)
        .setValue(m.user.id)
        .setEmoji('👤')
    );

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId(`support_transfer_select_${userId}_${channelId}`)
      .setPlaceholder('Wähle ein Team-Mitglied aus...')
      .addOptions(options.slice(0, 25));

    const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(selectMenu);

    await interaction.reply({
      content: '👥 **Wähle ein Team-Mitglied für die Übergabe aus:**',
      components: [row],
      ephemeral: true
    });
  } catch (error) {
    console.error('❌ Fehler im Transfer-Button:', error);
    if (interaction.replied || interaction.deferred) {
      await interaction.followUp({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    } else {
      await interaction.reply({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    }
  }
}

export async function handleSupportTransferSelect(interaction: StringSelectMenuInteraction, client: Client) {
  try {
    const member = interaction.guild?.members.cache.get(interaction.user.id);
    if (!hasTeamRole(member)) {
      await interaction.reply({ content: '❌ Du hast keine Berechtigung, Support-Fälle zu übergeben.', ephemeral: true });
      return;
    }

    const parts = interaction.customId.split('_');
    const userId = parts[3];
    const channelId = parts[4];
    const targetMemberId = interaction.values[0];

    // Channel aus der customId gegen die verwalteten Support-Channels prüfen
    if (!isManagedSupportChannel(channelId)) {
      log(`⚠️ Transfer-Select mit ungültigem Channel ${channelId} von ${interaction.user.username} abgelehnt`);
      await interaction.reply({ content: '❌ Ungültiger Support-Channel.', ephemeral: true });
      return;
    }

    await interaction.deferUpdate();

    const supportChannel = await client.channels.fetch(channelId);
    if (!supportChannel?.isVoiceBased()) {
      await interaction.followUp({ content: '❌ Support-Channel nicht gefunden.', ephemeral: true });
      return;
    }

    // Zielperson serverseitig gegen dieselben Kriterien prüfen, mit denen die Auswahl gebaut wurde:
    // Team-Rolle, kein Bot, nicht man selbst und tatsächlich im Support-Channel
    const targetMember = supportChannel.members.get(targetMemberId);
    if (
      !targetMember ||
      targetMember.user.bot ||
      targetMember.user.id === interaction.user.id ||
      !hasTeamRole(targetMember)
    ) {
      log(`⚠️ Transfer-Select auf ungültiges Ziel ${targetMemberId} von ${interaction.user.username} abgelehnt`);
      await interaction.followUp({
        content: '❌ Ungültige Auswahl: Die Person ist kein Team-Mitglied im Support-Channel.',
        ephemeral: true
      });
      return;
    }

    if (targetMember.voice.channelId !== channelId && targetMember.voice.channelId) {
      await targetMember.voice.setChannel(channelId);
    }

    const session = activeSupportSessions.get(userId);
    if (session) {
      if (!session.transferHistory) session.transferHistory = [];
      session.transferHistory.push({
        from: interaction.user.username,
        to: targetMember.user.username,
        timestamp: new Date()
      });
      session.supporterId = targetMember.user.id;
      session.supporterUsername = targetMember.user.username;
    }

    await interaction.followUp({
      content: `✅ Support-Fall wurde an **${targetMember.user.username}** übergeben.`,
      ephemeral: true
    });

    // Update Support-Nachricht in Notification-Channel.
    // Der Transfer ist an dieser Stelle bereits vollzogen; ohne Channel-Kontext
    // (z. B. nicht gecachter Channel) entfaellt lediglich die Aktualisierung.
    if (!interaction.channel) {
      log(`⚠️ Kein Channel-Kontext – Support-Nachricht für ${userId} nicht aktualisiert`);
      return;
    }

    const messages = await interaction.channel.messages.fetch({ limit: 50 });
    const supportMessage = messages.find((msg: any) => {
      if (msg.embeds.length > 0 && msg.embeds[0].description) {
        return (
          msg.embeds[0].description.includes(userId) &&
          msg.embeds[0].description.includes('Support-Anfrage') &&
          msg.components.length > 0
        );
      }
      return false;
    });

    if (supportMessage) {
      const actionRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`support_end_${userId}_${channelId}`)
          .setLabel('Beenden')
          .setEmoji('✅')
          .setStyle(ButtonStyle.Danger),
        new ButtonBuilder()
          .setCustomId(`support_transfer_${userId}_${channelId}`)
          .setLabel('Übergeben')
          .setEmoji('🔄')
          .setStyle(ButtonStyle.Primary)
      );

      const currentEmbed = supportMessage.embeds[0];
      if (currentEmbed) {
        const updatedEmbed = EmbedBuilder.from(currentEmbed)
          .setColor(FARBE.blau)
          .setDescription(
            currentEmbed.description +
              `\n\n🔄 **Übergeben von ${interaction.user.username}** → **${targetMember.user.username}**`
          );

        await supportMessage.edit({ embeds: [updatedEmbed], components: [actionRow] });
      }
    }
  } catch (error) {
    console.error('❌ Fehler in Transfer-Select:', error);
    if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    } else {
      await interaction.followUp({ content: '❌ Ein Fehler ist aufgetreten.', ephemeral: true });
    }
  }
}
