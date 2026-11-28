import { Client, EmbedBuilder, TextChannel, GuildMember, GuildBan, AuditLogEvent } from 'discord.js';
import { FARBE, KANAELE } from '../config';

/** Audit-Log in 🗒️┃DC-Logs: Beitritte, Austritte, gelöschte Nachrichten, Bans. */
const LOG_CHANNEL_ID = KANAELE.auditLog;

// Backticks neutralisieren damit Nutzerinhalt nicht aus dem Markdown-Code-Block ausbrechen kann
function escapeCodeBlock(text: string): string {
  return text.replace(/`/g, 'ˋ');
}

interface LogEntry {
  title: string;
  description: string;
  color: number;
  emoji: string;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
}

async function sendLog(client: Client, log: LogEntry) {
  if (!LOG_CHANNEL_ID) return;
  try {
    const channel = await client.channels.fetch(LOG_CHANNEL_ID) as TextChannel;
    if (!channel || !channel.isTextBased()) return;

    const embed = new EmbedBuilder()
      .setColor(log.color)
      .setTitle(`${log.emoji} ${log.title}`)
      .setDescription(log.description)
      .setTimestamp();

    if (log.fields) {
      embed.addFields(log.fields);
    }

    await channel.send({ embeds: [embed] }).catch(console.error);
  } catch (error) {
    console.error('❌ Fehler beim Zugriff auf Log-Channel:', error);
  }
}

export function initLogger(client: Client) {
  client.on('guildMemberAdd', async (member: GuildMember) => {
    await sendLog(client, {
      title: 'Mitglied beigetreten',
      description: `**${member.user.username}** (${member.id}) ist dem Server beigetreten`,
      color: FARBE.bernstein,
      emoji: '📥',
      fields: [
        { name: 'Benutzer', value: `<@${member.id}>`, inline: true },
        { name: 'Account erstellt', value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:f>`, inline: true }
      ]
    });
    // Bewusst keine Willkommens-DM.
  });

  client.on('guildMemberRemove', async (member: any) => {
    const username = member.user?.username ?? member.id;
    await sendLog(client, {
      title: 'Mitglied verlassen',
      description: `**${username}** (${member.id}) hat den Server verlassen`,
      color: FARBE.koralle,
      emoji: '📤',
      fields: [{ name: 'Benutzer', value: `<@${member.id}>`, inline: true }]
    });
  });

  client.on('messageDelete', async (message: any) => {
    // Nicht im Cache (z. B. vor dem Start geschrieben): Autor und Inhalt sind unbekannt.
    if (!message.author || message.author.bot) return;

    // Keine Inhalte aus privaten Ticket-Channels loggen (gleiche Erkennung wie handleTicketMessage)
    const channelName = message.channel?.name;
    if (channelName && channelName.includes('ticket-')) return;

    const rawContent = message.content?.substring(0, 100) || '[Keine Nachricht]';
    // Sicherheitsnetz: Passwort-Befehle nie im Klartext protokollieren
    const lowered = (message.content || '').trim().toLowerCase();
    const isSecret = lowered.startsWith('/vcjoin') || lowered.startsWith('/vcpassword');
    const content = isSecret ? '[Passwort redigiert]' : escapeCodeBlock(rawContent);

    // Audit-Log abfragen um herauszufinden wer die Nachricht gelöscht hat
    let deletedBy: string | null = null;
    try {
      const guild = message.guild;
      if (guild) {
        await new Promise(r => setTimeout(r, 1000)); // kurz warten bis Audit-Log aktualisiert
        const auditLogs = await guild.fetchAuditLogs({ type: AuditLogEvent.MessageDelete, limit: 5 });
        const entry = auditLogs.entries.find((e: any) => {
          const isRecent = Date.now() - e.createdTimestamp < 5000;
          const isMatchingTarget = e.target?.id === message.author?.id;
          const isMatchingChannel = e.extra?.channel?.id === message.channelId;
          return isRecent && isMatchingTarget && isMatchingChannel;
        });
        if (entry && entry.executor?.id !== message.author?.id) {
          deletedBy = entry.executor?.username ?? null;
        }
      }
    } catch {}

    const description = deletedBy
      ? `**${deletedBy}** löschte eine Nachricht von **${message.author?.username}** in <#${message.channelId}>`
      : `**${message.author?.username}** löschte eine eigene Nachricht in <#${message.channelId}>`;

    await sendLog(client, {
      title: 'Nachricht gelöscht',
      description,
      color: FARBE.koralle,
      emoji: '🗑️',
      fields: [
        { name: 'Autor', value: `<@${message.author?.id}>`, inline: true },
        { name: deletedBy ? 'Gelöscht von' : 'Gelöscht von', value: deletedBy ? `**${deletedBy}**` : `<@${message.author?.id}> (selbst)`, inline: true },
        { name: 'Channel', value: `<#${message.channelId}>`, inline: true },
        { name: 'Inhalt', value: `\`\`\`${content}\`\`\``, inline: false }
      ]
    });
  });

  client.on('guildBanAdd', async (ban: GuildBan) => {
    await sendLog(client, {
      title: 'Benutzer gebannt',
      description: `**${ban.user.username}** wurde vom Server gebannt`,
      color: FARBE.koralle,
      emoji: '🚫',
      fields: [
        { name: 'Benutzer', value: `<@${ban.user.id}>`, inline: true },
        { name: 'Grund', value: ban.reason || 'Kein Grund angegeben', inline: false }
      ]
    });
  });

  client.on('guildBanRemove', async (ban: GuildBan) => {
    await sendLog(client, {
      title: 'Ban aufgehoben',
      description: `Ban von **${ban.user.username}** wurde aufgehoben`,
      color: FARBE.bernstein,
      emoji: '✅',
      fields: [{ name: 'Benutzer', value: `<@${ban.user.id}>`, inline: true }]
    });
  });

  console.log('✅ Logger-System aktiviert');
}
