import { ActionRowBuilder, ButtonBuilder, ButtonInteraction, ButtonStyle, EmbedBuilder, GuildMember } from 'discord.js';
import { FARBE, MARKE, NOTIFY_ROLLEN } from '../config';

/**
 * Benachrichtigungs-Rollen im Kanal 🔔┃Rollen.
 *
 * Die Nachricht gibt es schon (vom alten Bot, aber vom selben Bot-Account gepostet), deshalb
 * wird sie nur bearbeitet. Die Button-IDs `role_*` bleiben gleich, damit auch eine nicht
 * aktualisierte Nachricht weiter funktioniert.
 */

export function rollenNachricht() {
  const embed = new EmbedBuilder()
    .setColor(FARBE.marke)
    .setAuthor({ name: 'EarthCraft', iconURL: MARKE.logo })
    .setTitle('🔔 Benachrichtigungen')
    .setDescription(
      'Entscheide selbst, wobei du gepingt wirst. Ein Klick schaltet die Rolle **an**, ' +
        'ein zweiter wieder **aus**. Die Bestätigung siehst nur du.\n​'
    )
    .addFields(
      ...NOTIFY_ROLLEN.map((r) => ({ name: `${r.emoji} ${r.label}`, value: `> ${r.beschreibung}`, inline: false }))
    )
    .setThumbnail(MARKE.logo)
    .setFooter({ text: MARKE.footer });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    ...NOTIFY_ROLLEN.map((r) =>
      new ButtonBuilder().setCustomId(r.buttonId).setLabel(r.label).setEmoji(r.emoji).setStyle(ButtonStyle.Secondary)
    )
  );

  return { content: '', embeds: [embed], components: [row] };
}

export function istRollenButton(customId: string): boolean {
  return NOTIFY_ROLLEN.some((r) => r.buttonId === customId) || customId === 'role_slowMC';
}

export async function handleRollenButton(interaction: ButtonInteraction) {
  // SlowMC gibt es nicht mehr; alte Nachrichten können den Knopf noch zeigen.
  const eintrag = NOTIFY_ROLLEN.find((r) => r.buttonId === interaction.customId);
  if (!eintrag) {
    await interaction.reply({ content: '❌ Diese Benachrichtigung gibt es nicht mehr.', ephemeral: true });
    return;
  }

  await interaction.deferReply({ ephemeral: true });
  const member = (interaction.member as GuildMember | null) ?? (await interaction.guild?.members.fetch(interaction.user.id).catch(() => null));
  if (!member || !interaction.guild) {
    await interaction.editReply({ content: '❌ Das geht nur auf dem Server.' });
    return;
  }

  const rolle = interaction.guild.roles.cache.get(eintrag.rolle) ?? (await interaction.guild.roles.fetch(eintrag.rolle).catch(() => null));
  if (!rolle) {
    console.error(`❌ Benachrichtigungs-Rolle ${eintrag.rolle} (${eintrag.label}) nicht gefunden`);
    await interaction.editReply({ content: '❌ Die Rolle wurde nicht gefunden. Bitte melde das dem Team.' });
    return;
  }

  try {
    if (member.roles.cache.has(rolle.id)) {
      await member.roles.remove(rolle, 'Benachrichtigung abbestellt');
      await interaction.editReply({ content: `🔕 **${eintrag.label}** ist aus. Du wirst dafür nicht mehr gepingt.` });
    } else {
      await member.roles.add(rolle, 'Benachrichtigung bestellt');
      await interaction.editReply({ content: `🔔 **${eintrag.label}** ist an. Du wirst ab jetzt gepingt.` });
    }
  } catch (error) {
    console.error(`❌ Rolle ${rolle.name} für ${member.user.username} umschalten:`, error);
    await interaction.editReply({ content: '❌ Das hat nicht geklappt. Bitte versuch es später noch einmal.' });
  }
}
