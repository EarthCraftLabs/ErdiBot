import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  SeparatorSpacingSize,
  TextDisplayBuilder,
  ThumbnailBuilder
} from 'discord.js';
import { FARBE, KANAELE, LINKS, MARKE, MINECRAFT } from '../config';

/**
 * Die Infokarte im Kanal ℹ️┃Infos.
 *
 * Gebaut mit den Discord-Komponenten (Container, Abschnitte, Link-Buttons): Alle Links sind
 * Knöpfe, nichts muss man abtippen. Ändert sich ein Link, nur `LINKS` in config.ts anpassen
 * und `/info` ausführen – die bestehende Karte wird dann bearbeitet statt neu gepostet.
 */

function link(label: string, url: string, emoji: string): ButtonBuilder {
  return new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setURL(url).setEmoji(emoji);
}

function trenner(gross = false): SeparatorBuilder {
  return new SeparatorBuilder().setDivider(true).setSpacing(gross ? SeparatorSpacingSize.Large : SeparatorSpacingSize.Small);
}

export function infoKarte() {
  const karte = new ContainerBuilder()
    .setAccentColor(FARBE.marke)
    .addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(MARKE.banner).setDescription('Das EarthCraft-Team'))
    )
    .addSectionComponents(
      new SectionBuilder()
        .addTextDisplayComponents(
          new TextDisplayBuilder().setContent(
            '# 🌍 Willkommen auf EarthCraft!\n' +
              'Schön, dass du da bist! Hier findest du alles Wichtige auf einen Blick: ' +
              'wie du mitspielst, die Regeln und wo du uns überall findest.'
          )
        )
        .setThumbnailAccessory(new ThumbnailBuilder().setURL(MARKE.logo).setDescription('EarthCraft-Logo'))
    )
    .addSeparatorComponents(trenner(true))

    // Mitspielen
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## 🎮 Mitspielen\n' +
          `**Server-Adresse:** \`${MINECRAFT.host}\`\n` +
          'Die Anmeldung für **Episode 3** läuft über unsere Website. ' +
          'Danach landest du automatisch auf der Whitelist.'
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(link('Jetzt für Episode 3 anmelden', LINKS.anmelden, '📝'))
    )
    .addSeparatorComponents(trenner())

    // Regelwerke
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## 📜 Regelwerke\n' +
          'Mit deiner Teilnahme akzeptierst du **beide** Regelwerke. Bitte lies sie dir einmal durch.\n' +
          `Die Discord-Regeln findest du außerdem in <#${KANAELE.regelwerk}>.`
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        link('EarthCraft-Regelwerk', LINKS.regelwerkEarthcraft, '🌍'),
        link('Golden-Gaming-Regelwerk', LINKS.regelwerkGoldenGaming, '🏆')
      )
    )
    .addSeparatorComponents(trenner())

    // Links
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## 🌐 EarthCraft im Netz\n' +
          'Auf der Website gibt es alle News, das Team und die Anmeldung. ' +
          'Im Linktree stehen alle Kanäle, bei den Creatorn siehst du, wer gerade live ist.'
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        link('Website', LINKS.website, '🌐'),
        link('Linktree', LINKS.linktree, '🔗'),
        link('Creator', LINKS.creator, '🎥')
      )
    )
    .addSeparatorComponents(trenner())

    // Community
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## 💬 Community\n' +
          `Lade deine Freunde ein: **${LINKS.discordEarthcraft.replace('https://', '')}**\n` +
          'EarthCraft gehört zum **Golden-Gaming-Netzwerk**, schau dort auch vorbei!'
      )
    )
    .addActionRowComponents(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        link('EarthCraft-Discord', LINKS.discordEarthcraft, '📨'),
        link('Golden-Gaming-Discord', LINKS.discordGoldenGaming, '🏆')
      )
    )
    .addSeparatorComponents(trenner())

    // Hinweise
    .addTextDisplayComponents(
      new TextDisplayBuilder().setContent(
        '## 🔔 Nichts mehr verpassen\n' +
          `In <#${KANAELE.rollen}> wählst du aus, wobei du gepingt werden willst.\n` +
          `Fragen oder Probleme? Öffne ein Ticket in <#${KANAELE.ticketPanel}>.`
      )
    )
    .addSeparatorComponents(trenner(true))
    .addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${MARKE.footer} · earthcraft.live`));

  return {
    components: [karte],
    flags: MessageFlags.IsComponentsV2 as const,
    allowedMentions: { parse: [] as never[] }
  };
}
