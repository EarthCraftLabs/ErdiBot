import { ChatInputCommandInteraction, Client, EmbedBuilder, GuildMember, PermissionFlagsBits } from 'discord.js';
import {
  getDynamicChannels,
  getChannelOwner,
  getChannelPassword,
  setChannelPassword,
  isChannelLocked,
  setChannelLocked,
  setChannelOwner,
  isPasswordTaken,
  sanitizeChannelName
} from '../voice/dynamic-channels';

// Mindestlänge für Channel-Passwörter (gegen triviales Raten)
const MIN_PASSWORD_LENGTH = 8;

// Rate-Limit für /vcjoin: max. 5 Fehlversuche pro User in 10 Minuten.
// Greift in vcJoinCore, damit BEIDE Wege (Slash-Command und Text-Variante
// aus src/index.ts) über dieselbe Zählung laufen.
const JOIN_FAIL_WINDOW_MS = 10 * 60 * 1000;
const JOIN_FAIL_MAX = 5;
// userId → { count, windowStart }
const joinFailures = new Map<string, { count: number; windowStart: number }>();

/** Entfernt abgelaufene Einträge, damit die Map nicht unbegrenzt wächst. */
function cleanupJoinFailures(now: number) {
  for (const [userId, entry] of joinFailures) {
    if (now - entry.windowStart >= JOIN_FAIL_WINDOW_MS) joinFailures.delete(userId);
  }
}

function registerJoinFailure(userId: string, now: number) {
  const entry = joinFailures.get(userId);
  if (!entry || now - entry.windowStart >= JOIN_FAIL_WINDOW_MS) {
    joinFailures.set(userId, { count: 1, windowStart: now });
  } else {
    entry.count += 1;
  }
}

function isOwner(channelId: string, userId: string): boolean {
  return getChannelOwner(channelId) === userId;
}

function getUserDynamicChannel(voiceChannelId: string | null): string | null {
  if (!voiceChannelId) return null;
  const channels = getDynamicChannels();
  return channels.has(voiceChannelId) ? voiceChannelId : null;
}

// /vcname <name>
export async function handleVcName(interaction: ChatInputCommandInteraction, client: Client) {
  const member = interaction.guild?.members.cache.get(interaction.user.id);
  const channelId = getUserDynamicChannel(member?.voice.channelId ?? null);

  if (!channelId) {
    await interaction.reply({ content: '❌ Du bist in keinem eigenen Talk.', ephemeral: true });
    return;
  }

  if (!isOwner(channelId, interaction.user.id)) {
    await interaction.reply({ content: '❌ Nur der **Owner** des Channels kann diesen Befehl nutzen.', ephemeral: true });
    return;
  }

  // Mention-Syntax entfernen — der Name landet später in Bot-Nachrichten
  const newName = sanitizeChannelName(interaction.options.getString('name', true));
  if (newName.length < 1) {
    await interaction.reply({
      content: '❌ Der Name enthält keine gültigen Zeichen. Erlaubt sind keine Mentions (`<`, `>`, `@`, `&`, `#`).',
      ephemeral: true
    });
    return;
  }
  if (newName.length > 90) {
    await interaction.reply({ content: '❌ Der Name darf höchstens 90 Zeichen lang sein.', ephemeral: true });
    return;
  }

  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isVoiceBased()) {
      await interaction.reply({ content: '❌ Channel nicht gefunden.', ephemeral: true });
      return;
    }

    await channel.setName(`🎙️ ${newName}`);
    await interaction.reply({ content: `✅ Channel wurde in **🎙️ ${newName}** umbenannt.`, ephemeral: true });
  } catch (error) {
    console.error('❌ Fehler bei /vcname:', error);
    await interaction.reply({ content: '❌ Fehler beim Umbenennen des Channels.', ephemeral: true });
  }
}

// /vclock
export async function handleVcLock(interaction: ChatInputCommandInteraction, client: Client) {
  const member = interaction.guild?.members.cache.get(interaction.user.id);
  const channelId = getUserDynamicChannel(member?.voice.channelId ?? null);

  if (!channelId) {
    await interaction.reply({ content: '❌ Du bist in keinem eigenen Talk.', ephemeral: true });
    return;
  }

  if (!isOwner(channelId, interaction.user.id)) {
    await interaction.reply({ content: '❌ Nur der **Owner** des Channels kann diesen Befehl nutzen.', ephemeral: true });
    return;
  }

  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isVoiceBased()) {
      await interaction.reply({ content: '❌ Channel nicht gefunden.', ephemeral: true });
      return;
    }

    const currentlyLocked = isChannelLocked(channelId);

    if (currentlyLocked) {
      // Entsperren
      await channel.permissionOverwrites.edit(interaction.guild!.roles.everyone, {
        Connect: null
      });
      setChannelLocked(channelId, false);
      await interaction.reply({ content: '🔓 Channel ist jetzt **öffentlich** — alle können beitreten.', ephemeral: true });
    } else {
      // Sperren — Owner darf trotzdem rein
      await channel.permissionOverwrites.edit(interaction.guild!.roles.everyone, {
        Connect: false
      });
      // Owner hat explizit Connect-Recht
      const ownerMember = interaction.guild?.members.cache.get(interaction.user.id);
      if (ownerMember) {
        await channel.permissionOverwrites.edit(ownerMember, { Connect: true });
      }
      setChannelLocked(channelId, true);
      await interaction.reply({ content: '🔒 Channel ist jetzt **gesperrt** — nur du und Whitelisted-User können beitreten.', ephemeral: true });
    }
  } catch (error) {
    console.error('❌ Fehler bei /vclock:', error);
    await interaction.reply({ content: '❌ Fehler beim Sperren/Entsperren des Channels.', ephemeral: true });
  }
}

// /vcowner @user
export async function handleVcOwner(interaction: ChatInputCommandInteraction, client: Client) {
  const member = interaction.guild?.members.cache.get(interaction.user.id);
  const channelId = getUserDynamicChannel(member?.voice.channelId ?? null);

  if (!channelId) {
    await interaction.reply({ content: '❌ Du bist in keinem eigenen Talk.', ephemeral: true });
    return;
  }

  if (!isOwner(channelId, interaction.user.id)) {
    await interaction.reply({ content: '❌ Nur der **Owner** des Channels kann diesen Befehl nutzen.', ephemeral: true });
    return;
  }

  const targetUser = interaction.options.getUser('user', true);
  if (targetUser.id === interaction.user.id) {
    await interaction.reply({ content: '❌ Du bist bereits der Owner.', ephemeral: true });
    return;
  }
  if (targetUser.bot) {
    await interaction.reply({ content: '❌ Bots können kein Owner sein.', ephemeral: true });
    return;
  }

  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isVoiceBased()) {
      await interaction.reply({ content: '❌ Channel nicht gefunden.', ephemeral: true });
      return;
    }

    const targetMember = channel.members.get(targetUser.id);
    if (!targetMember) {
      await interaction.reply({ content: '❌ Dieser User ist nicht im Channel.', ephemeral: true });
      return;
    }

    setChannelOwner(channelId, targetUser.id);

    await channel.send({ content: `👑 **${targetUser.username}** ist jetzt der neue Owner dieses Channels.` });
    await interaction.reply({ content: `✅ **${targetUser.username}** ist jetzt der Owner.`, ephemeral: true });
  } catch (error) {
    console.error('❌ Fehler bei /vcowner:', error);
    await interaction.reply({ content: '❌ Fehler beim Übertragen der Ownership.', ephemeral: true });
  }
}

// /vcpassword <password>
export async function handleVcPassword(interaction: ChatInputCommandInteraction, client: Client) {
  const member = interaction.guild?.members.cache.get(interaction.user.id);
  const channelId = getUserDynamicChannel(member?.voice.channelId ?? null);

  if (!channelId) {
    await interaction.reply({ content: '❌ Du bist in keinem eigenen Talk.', ephemeral: true });
    return;
  }

  if (!isOwner(channelId, interaction.user.id)) {
    await interaction.reply({ content: '❌ Nur der **Owner** des Channels kann diesen Befehl nutzen.', ephemeral: true });
    return;
  }

  // Die Option ist Pflicht, ein leeres Passwort geht also nicht: „aus“ entfernt den Schutz.
  const eingabe = interaction.options.getString('passwort', true).trim();
  const password = ['aus', 'off', '-'].includes(eingabe.toLowerCase()) ? '' : eingabe;

  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isVoiceBased()) {
      await interaction.reply({ content: '❌ Channel nicht gefunden.', ephemeral: true });
      return;
    }

    if (password === '') {
      // Passwort entfernen → Channel entsperren
      setChannelPassword(channelId, '');
      setChannelLocked(channelId, false);
      await channel.permissionOverwrites.edit(interaction.guild!.roles.everyone, { Connect: null });
      await interaction.reply({ content: '🔓 Passwortschutz wurde **entfernt**. Channel ist wieder öffentlich.', ephemeral: true });
    } else {
      // Passwort setzen → Channel sperren
      if (password.length < MIN_PASSWORD_LENGTH) {
        await interaction.reply({
          content: `❌ Das Passwort muss mindestens **${MIN_PASSWORD_LENGTH} Zeichen** lang sein.`,
          ephemeral: true
        });
        return;
      }
      // Kollisionen werden NICHT mehr an den Nutzer gemeldet: eine Ablehnung
      // ("bereits vergeben") wäre ein Passwort-Orakel für fremde Channels.
      // Die Kollision wird zugelassen und nur serverseitig protokolliert.
      if (isPasswordTaken(password, channelId)) {
        console.warn(`⚠️ [vcpassword] Passwort-Kollision für Channel ${channelId} — wird still zugelassen.`);
      }
      setChannelPassword(channelId, password);
      setChannelLocked(channelId, true);
      await channel.permissionOverwrites.edit(interaction.guild!.roles.everyone, { Connect: false });
      // Owner behält Zugang
      const ownerMember = interaction.guild?.members.cache.get(interaction.user.id);
      if (ownerMember) {
        await channel.permissionOverwrites.edit(ownerMember, { Connect: true });
      }
      await interaction.reply({
        content: `🔐 Passwort gesetzt. Andere Spieler können mit \`/vcjoin ${password}\` beitreten.`,
        ephemeral: true
      });
    }
  } catch (error) {
    console.error('❌ Fehler bei /vcpassword:', error);
    await interaction.reply({ content: '❌ Fehler beim Setzen des Passworts.', ephemeral: true });
  }
}

// Shared vcjoin logic — returns a reply string or null on success
async function vcJoinCore(member: GuildMember, inputPassword: string, client: Client): Promise<string> {
  // Rate-Limit prüfen (gilt für Slash-Command UND Text-Variante)
  const now = Date.now();
  cleanupJoinFailures(now);

  const failEntry = joinFailures.get(member.id);
  if (failEntry && failEntry.count >= JOIN_FAIL_MAX) {
    const remainingMs = JOIN_FAIL_WINDOW_MS - (now - failEntry.windowStart);
    const remainingMin = Math.max(1, Math.ceil(remainingMs / 60_000));
    return `❌ Zu viele fehlgeschlagene Versuche. Bitte warte **${remainingMin} Minute(n)** und versuche es dann erneut.`;
  }

  const channels = getDynamicChannels();

  // ALLE Treffer sammeln (kein `break`): Seit Kollisionen still zugelassen werden
  // (siehe handleVcPassword), könnte der erste Treffer in Map-Einfügereihenfolge ein
  // FREMDER, älterer Channel sein — der Nutzer bekäme dort dauerhaft Connect: true.
  const matches: string[] = [];
  for (const [channelId] of channels) {
    const pw = getChannelPassword(channelId);
    if (pw && pw === inputPassword) {
      matches.push(channelId);
    }
  }

  if (matches.length === 0) {
    registerJoinFailure(member.id, now);
    return '❌ Kein Channel mit diesem Passwort gefunden.';
  }

  if (matches.length > 1) {
    // Mehrdeutig → kein Zugang. Kein Fehlversuch, da das Passwort gültig war.
    console.warn(`⚠️ [vcjoin] Mehrdeutiges Passwort — ${matches.length} Treffer, Zugang verweigert.`);
    return '❌ Dieses Passwort ist mehrdeutig. Bitte lass den Channel-Besitzer ein neues Passwort setzen.';
  }

  const targetChannelId = matches[0];

  try {
    const channel = await client.channels.fetch(targetChannelId);
    if (!channel?.isVoiceBased()) {
      return '❌ Channel nicht mehr verfügbar.';
    }

    await channel.permissionOverwrites.edit(member, { Connect: true });

    // KEIN Reset des Fehlversuchszählers bei Erfolg: Ein Angreifer könnte sonst auf
    // seinem eigenen Channel ein Passwort setzen, 5-mal auf fremde Channels raten und
    // sich mit einem Join auf den eigenen Channel den Zähler löschen — beliebig oft.
    // Das 10-Minuten-Fenster verfällt ohnehin von selbst.

    if (member.voice.channelId) {
      await member.voice.setChannel(targetChannelId);
      return `✅ Du wurdest in **${channel.name}** verschoben.`;
    } else {
      return `✅ Du hast Zugang zu **${channel.name}** erhalten. Tritt dem Channel jetzt bei!`;
    }
  } catch (error) {
    console.error('❌ Fehler bei vcJoinCore:', error);
    return '❌ Fehler beim Beitreten des Channels.';
  }
}

// /vcjoin <password>
export async function handleVcJoin(interaction: ChatInputCommandInteraction, client: Client) {
  const member = interaction.guild?.members.cache.get(interaction.user.id);
  if (!member) {
    await interaction.reply({ content: '❌ Fehler beim Laden deiner Daten.', ephemeral: true });
    return;
  }

  const inputPassword = interaction.options.getString('passwort', true).trim();
  const result = await vcJoinCore(member, inputPassword, client);
  await interaction.reply({ content: result, ephemeral: true });
}

// Text-based /vcjoin in the designated channel (for users without slash command access)
export { vcJoinCore };

// /vckick @user
export async function handleVcKick(interaction: ChatInputCommandInteraction, client: Client) {
  const member = interaction.guild?.members.cache.get(interaction.user.id);
  const channelId = getUserDynamicChannel(member?.voice.channelId ?? null);

  if (!channelId) {
    await interaction.reply({ content: '❌ Du bist in keinem eigenen Talk.', ephemeral: true });
    return;
  }

  if (!isOwner(channelId, interaction.user.id)) {
    await interaction.reply({ content: '❌ Nur der **Owner** des Channels kann diesen Befehl nutzen.', ephemeral: true });
    return;
  }

  const targetUser = interaction.options.getUser('user', true);

  if (targetUser.id === interaction.user.id) {
    await interaction.reply({ content: '❌ Du kannst dich nicht selbst kicken.', ephemeral: true });
    return;
  }
  if (targetUser.bot) {
    await interaction.reply({ content: '❌ Bots können nicht gekickt werden.', ephemeral: true });
    return;
  }

  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isVoiceBased()) {
      await interaction.reply({ content: '❌ Channel nicht gefunden.', ephemeral: true });
      return;
    }

    const targetMember = channel.members.get(targetUser.id);
    if (!targetMember) {
      await interaction.reply({ content: '❌ Dieser User ist nicht in deinem Channel.', ephemeral: true });
      return;
    }

    // Verbindung trennen (in keinen Channel verschieben)
    await targetMember.voice.disconnect();

    // Connect-Recht entziehen damit er nicht sofort wieder beitreten kann
    await channel.permissionOverwrites.edit(targetMember, { Connect: false });

    await interaction.reply({ content: `✅ **${targetUser.username}** wurde aus dem Channel getrennt.`, ephemeral: true });
  } catch (error) {
    console.error('❌ Fehler bei /vckick:', error);
    await interaction.reply({ content: '❌ Fehler beim Trennen des Users.', ephemeral: true });
  }
}
