import { ChatInputCommandInteraction, GuildMember, PermissionFlagsBits } from 'discord.js';
import { KANAELE, ROLLEN } from '../config';
import { infoKartePflegen, rollenNachrichtPflegen } from '../panels';

async function istAdmin(interaction: ChatInputCommandInteraction): Promise<boolean> {
  const member =
    (interaction.member as GuildMember | null) ?? (await interaction.guild?.members.fetch(interaction.user.id).catch(() => null));
  if (!member) return false;
  return (
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild) ||
    member.roles.cache.has(ROLLEN.admin)
  );
}

/** /info [aufraeumen] – Infokarte posten bzw. bearbeiten. */
export async function handleInfo(interaction: ChatInputCommandInteraction) {
  if (!(await istAdmin(interaction))) {
    await interaction.reply({ content: '❌ Dafür brauchst du Admin-Rechte.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  const aufraeumen = interaction.options.getBoolean('aufraeumen') ?? false;
  try {
    const ergebnis = await infoKartePflegen(interaction.client, aufraeumen);
    await interaction.editReply({
      content:
        `✅ Infokarte ${ergebnis.aktion} in <#${KANAELE.infos}>` +
        (ergebnis.geloescht ? ` (${ergebnis.geloescht} alte Nachricht(en) gelöscht).` : '.')
    });
  } catch (error) {
    console.error('❌ /info:', error);
    await interaction.editReply({ content: '❌ Die Infokarte konnte nicht gepostet werden. Details stehen im Bot-Log.' });
  }
}

/** /rollen – Benachrichtigungs-Nachricht neu aufbauen (gleiche Nachricht, gleiche ID). */
export async function handleRollen(interaction: ChatInputCommandInteraction) {
  if (!(await istAdmin(interaction))) {
    await interaction.reply({ content: '❌ Dafür brauchst du Admin-Rechte.', ephemeral: true });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  try {
    await rollenNachrichtPflegen(interaction.client);
    await interaction.editReply({ content: `✅ Rollen-Nachricht in <#${KANAELE.rollen}> aktualisiert.` });
  } catch (error) {
    console.error('❌ /rollen:', error);
    await interaction.editReply({ content: '❌ Die Rollen-Nachricht konnte nicht aktualisiert werden. Details stehen im Bot-Log.' });
  }
}
