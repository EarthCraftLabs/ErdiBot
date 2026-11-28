import {
  VoiceState,
  Client,
  ChannelType,
  EmbedBuilder,
  PermissionFlagsBits
} from 'discord.js';

import { FARBE, GUILD_ID, KANAELE } from '../config';
import { getSetting, setSetting } from '../database';

/** Kategorie 🌎 | Spieler Bereich – dort liegen Erstell-Kanal und eigene Talks. */
const DYNAMIC_CATEGORY_ID = KANAELE.eigeneTalksKategorie;
const TRIGGER_NAME = '➕┃Talk erstellen';
const TRIGGER_KEY = 'kanal.talk-erstellen';

/** ID des Erstell-Kanals; wird beim Start angelegt, falls es ihn nicht gibt. */
let TRIGGER_CHANNEL_ID = '';

/**
 * Sorgt dafür, dass es den Kanal „➕┃Talk erstellen“ gibt. Die ID steht in der Datenbank;
 * hat jemand den Kanal gelöscht, entsteht er neu (am Ende der Kategorie, danach frei verschiebbar).
 */
export async function sicherstelleTriggerKanal(client: Client) {
  const guild = await client.guilds.fetch(GUILD_ID);
  const gespeichert = getSetting(TRIGGER_KEY);
  if (gespeichert) {
    const vorhanden = await guild.channels.fetch(gespeichert).catch(() => null);
    if (vorhanden) {
      TRIGGER_CHANNEL_ID = vorhanden.id;
      return;
    }
  }
  const kanal = await guild.channels.create({
    name: TRIGGER_NAME,
    type: ChannelType.GuildVoice,
    parent: DYNAMIC_CATEGORY_ID,
    userLimit: 1,
    reason: 'Erstell-Kanal für eigene Talks'
  });
  TRIGGER_CHANNEL_ID = kanal.id;
  setSetting(TRIGGER_KEY, kanal.id);
  log(`➕ Erstell-Kanal angelegt: ${kanal.id}`);
}

export function triggerKanalId(): string {
  return TRIGGER_CHANNEL_ID;
}

/**
 * Übernimmt nach einem Neustart die eigenen Talks, die noch in der Kategorie liegen
 * (erkennbar am 🎙️ vorne). Der Zustand liegt nur im Speicher; ohne das würden sie nie
 * wieder aufgeräumt. Passwörter und Sperren gehen beim Neustart verloren.
 */
export async function uebernehmeBestehendeTalks(client: Client) {
  const guild = await client.guilds.fetch(GUILD_ID);
  const kanaele = await guild.channels.fetch();
  for (const kanal of kanaele.values()) {
    if (!kanal || kanal.type !== ChannelType.GuildVoice) continue;
    if (kanal.parentId !== DYNAMIC_CATEGORY_ID || kanal.id === TRIGGER_CHANNEL_ID) continue;
    if (!kanal.name.startsWith('🎙️')) continue;

    const menschen = kanal.members.filter((m) => !m.user.bot);
    dynamicChannels.set(kanal.id, null);
    const owner = menschen.first();
    if (owner) {
      channelOwners.set(kanal.id, owner.id);
      userChannels.set(owner.id, kanal.id);
    } else {
      await scheduleChannelDeletion(client, kanal.id, 5_000);
    }
    log(`♻️ Talk übernommen: ${kanal.name} (${menschen.size} drin)`);
  }
}

// channelId → deleteTimer
const dynamicChannels = new Map<string, NodeJS.Timeout | null>();
// channelId → ownerId
const channelOwners = new Map<string, string>();
// userId → channelId (für "ein Channel pro User"-Limit)
const userChannels = new Map<string, string>();
// channelId → password (leer = kein Passwort)
const channelPasswords = new Map<string, string>();
// channelId → locked (boolean)
const channelLocked = new Map<string, boolean>();

function log(msg: string) {
  console.log(`[${new Date().toISOString()}] [DynVC] ${msg}`);
}

/**
 * Entfernt Mention-Syntax (`<`, `>`, `@`, `&`, `#`) sowie Steuerzeichen aus einem
 * Channel-Namen und normalisiert Mehrfach-Leerzeichen. Channel-Namen landen später
 * in Bot-Nachrichten — ohne Bereinigung wäre darüber Mention-Injection möglich.
 * Gibt einen leeren String zurück, wenn nichts Sinnvolles übrig bleibt.
 */
export function sanitizeChannelName(rawName: string): string {
  return (rawName || '')
    // Mention-/Kanal-/Rollen-Syntax neutralisieren
    .replace(/[<>@&#]/g, '')
    // Steuerzeichen entfernen
    .replace(/[\x00-\x1F\x7F]/g, '')
    // Mehrfache Leerzeichen (inkl. Zeilenumbrüche) zusammenfassen
    .replace(/\s+/g, ' ')
    .trim();
}

function isInDynamicChannel(channelId: string): boolean {
  return dynamicChannels.has(channelId);
}

export function getDynamicChannels(): Map<string, NodeJS.Timeout | null> {
  return dynamicChannels;
}

export function getChannelOwner(channelId: string): string | undefined {
  return channelOwners.get(channelId);
}

export function getChannelPassword(channelId: string): string | undefined {
  return channelPasswords.get(channelId);
}

export function setChannelPassword(channelId: string, password: string) {
  if (password === '') {
    channelPasswords.delete(channelId);
  } else {
    channelPasswords.set(channelId, password);
  }
}

export function isPasswordTaken(password: string, excludeChannelId?: string): boolean {
  for (const [channelId, pw] of channelPasswords.entries()) {
    if (pw === password && channelId !== excludeChannelId) return true;
  }
  return false;
}

export function isChannelLocked(channelId: string): boolean {
  return channelLocked.get(channelId) ?? false;
}

export function setChannelLocked(channelId: string, locked: boolean) {
  channelLocked.set(channelId, locked);
}

export function setChannelOwner(channelId: string, newOwnerId: string) {
  const oldOwnerId = channelOwners.get(channelId);
  if (oldOwnerId) userChannels.delete(oldOwnerId);
  channelOwners.set(channelId, newOwnerId);
  userChannels.set(newOwnerId, channelId);
}

async function sendWelcomeEmbed(channel: any, ownerMention: string, channelName: string) {
  try {
    const embed = new EmbedBuilder()
      .setColor(FARBE.marke)
      .setTitle(`🎙️ ${channelName}`)
      .setDescription(
        `${ownerMention} ist der **Owner** dieses Channels!\n\n` +
        `━━━━━━━━━━━━━━━━━━━━━\n` +
        `**📋 Verfügbare Befehle**\n\n` +
        `\`/vcname <name>\`\n┗ Channel umbenennen\n\n` +
        `\`/vclock\`\n┗ Channel sperren / entsperren\n\n` +
        `\`/vcowner @user\`\n┗ Ownership übertragen\n\n` +
        `\`/vcpassword <pw>\`\n┗ Passwortschutz setzen (\`aus\` = entfernen)\n\n` +
        `\`/vcjoin <pw>\`\n┗ Passwortgeschützten Channel beitreten\n\n` +
        `\`/vckick @user\`\n┗ User aus dem Channel trennen\n` +
        `━━━━━━━━━━━━━━━━━━━━━\n` +
        `⏳ Channel löscht sich **30 Sekunden** nach dem letzten Verlassen automatisch.`
      )
      .setFooter({ text: 'EarthCraft • Eigener Talk' })
      .setTimestamp();

    await channel.send({ embeds: [embed] });
  } catch (error) {
    console.error('❌ Fehler beim Senden des Welcome-Embeds:', error);
  }
}

async function scheduleChannelDeletion(client: Client, channelId: string, delayMs = 30_000) {
  // Bestehenden Timer abbrechen
  const existing = dynamicChannels.get(channelId);
  if (existing) clearTimeout(existing);

  const timer = setTimeout(async () => {
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isVoiceBased()) {
        dynamicChannels.delete(channelId);
        channelOwners.delete(channelId);
        channelPasswords.delete(channelId);
        channelLocked.delete(channelId);
        return;
      }

      if (channel.members.size === 0) {
        await channel.delete();
        const ownerId = channelOwners.get(channelId);
        if (ownerId) userChannels.delete(ownerId);
        dynamicChannels.delete(channelId);
        channelOwners.delete(channelId);
        channelPasswords.delete(channelId);
        channelLocked.delete(channelId);
        log(`🗑️ Dynamischer Channel ${channelId} gelöscht (leer)`);
      } else {
        // Doch noch jemand drin — Timer verwerfen
        dynamicChannels.set(channelId, null);
      }
    } catch {
      dynamicChannels.delete(channelId);
      channelOwners.delete(channelId);
      channelPasswords.delete(channelId);
      channelLocked.delete(channelId);
    }
  }, delayMs);

  dynamicChannels.set(channelId, timer);
}

export async function handleDynamicVoiceChannels(oldState: VoiceState, newState: VoiceState, client: Client) {
  const member = newState.member ?? oldState.member;
  if (!member || member.user.bot) return;

  // Spieler betritt Trigger-Channel → neuen Channel erstellen (oder in vorhandenen moven)
  if (TRIGGER_CHANNEL_ID && newState.channelId === TRIGGER_CHANNEL_ID && oldState.channelId !== TRIGGER_CHANNEL_ID) {
    try {
      const guild = newState.guild;

      // Prüfen ob User bereits einen Channel besitzt
      const existingChannelId = userChannels.get(member.user.id);
      if (existingChannelId && dynamicChannels.has(existingChannelId)) {
        try {
          const existingChannel = await client.channels.fetch(existingChannelId);
          if (existingChannel?.isVoiceBased()) {
            await member.voice.setChannel(existingChannelId);
            log(`↩️ ${member.user.username} hat bereits Channel ${existingChannelId} → zurückverschoben`);
            return;
          }
        } catch {}
        // Channel existiert nicht mehr → Eintrag aufräumen
        userChannels.delete(member.user.id);
      }

      // Anzeigename ist nutzerkontrolliert → gleiche Bereinigung wie bei /vcname.
      // Fällt der Name komplett weg, wird auf den Benutzernamen bzw. einen
      // generischen Namen zurückgegriffen.
      const displayName =
        sanitizeChannelName(member.displayName) ||
        sanitizeChannelName(member.user.username) ||
        'Voice-Channel';

      const newChannel = await guild.channels.create({
        name: `🎙️ ${displayName}`,
        type: ChannelType.GuildVoice,
        parent: DYNAMIC_CATEGORY_ID,
        userLimit: 99
      });

      dynamicChannels.set(newChannel.id, null);
      channelOwners.set(newChannel.id, member.user.id);
      userChannels.set(member.user.id, newChannel.id);
      log(`✅ Dynamischer Channel erstellt: ${newChannel.name} (${newChannel.id}) für ${member.user.username}`);

      // Spieler verschieben
      await member.voice.setChannel(newChannel.id);
      log(`➡️ ${member.user.username} → ${newChannel.name}`);

      // Willkommens-Embed senden
      await sendWelcomeEmbed(newChannel, `<@${member.user.id}>`, `🎙️ ${displayName}`);
    } catch (error) {
      console.error('❌ Fehler beim Erstellen des dynamischen Channels:', error);
    }
    return;
  }

  // Spieler verlässt einen dynamischen Channel
  if (oldState.channelId && isInDynamicChannel(oldState.channelId)) {
    const channelId = oldState.channelId;

    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel?.isVoiceBased()) {
        dynamicChannels.delete(channelId);
        channelOwners.delete(channelId);
        channelPasswords.delete(channelId);
        channelLocked.delete(channelId);
        return;
      }

      const remaining = channel.members.filter((m) => !m.user.bot);

      if (remaining.size === 0) {
        // Leer → Lösch-Timer starten
        log(`⏳ Channel ${channel.name} ist leer – wird in 30s gelöscht`);
        await scheduleChannelDeletion(client, channelId);
      } else {
        // Noch Spieler drin → Timer abbrechen
        const existing = dynamicChannels.get(channelId);
        if (existing) {
          clearTimeout(existing);
          dynamicChannels.set(channelId, null);
        }

        // Falls der Owner den Channel verlassen hat → Ownership übertragen
        if (channelOwners.get(channelId) === member.user.id) {
          const newOwner = remaining.first();
          if (newOwner) {
            userChannels.delete(member.user.id);
            userChannels.set(newOwner.user.id, channelId);
            channelOwners.set(channelId, newOwner.user.id);
            log(`👑 Ownership von ${channel.name} → ${newOwner.user.username}`);
            try {
              await channel.send({
                content: `👑 **${newOwner.user.username}** ist jetzt der neue Owner dieses Channels.`
              });
            } catch {}
          }
        }
      }
    } catch (error) {
      console.error('❌ Fehler beim VoiceState-Leave-Handling:', error);
    }
  }

  // Spieler betritt einen dynamischen Channel (z.B. via /vcjoin) → Lösch-Timer abbrechen
  if (newState.channelId && isInDynamicChannel(newState.channelId) && newState.channelId !== TRIGGER_CHANNEL_ID) {
    const existing = dynamicChannels.get(newState.channelId);
    if (existing) {
      clearTimeout(existing);
      dynamicChannels.set(newState.channelId, null);
      log(`⏸️ Lösch-Timer für ${newState.channelId} abgebrochen (neuer Spieler)`);
    }
  }
}

export async function cleanupDynamicChannels(client: Client) {
  for (const [channelId, timer] of dynamicChannels.entries()) {
    if (timer) clearTimeout(timer);
    try {
      const channel = await client.channels.fetch(channelId);
      if (channel) await (channel as any).delete();
      log(`🗑️ Shutdown-Cleanup: Channel ${channelId} gelöscht`);
    } catch {}
  }
  dynamicChannels.clear();
  channelOwners.clear();
  channelPasswords.clear();
  channelLocked.clear();
  userChannels.clear();
}
