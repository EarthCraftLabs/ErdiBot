import { PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';

/**
 * Alle Slash-Befehle. Sie werden beim Start für den EarthCraft-Server registriert
 * (Guild-Befehle wirken sofort, globale bräuchten bis zu einer Stunde).
 */
export const BEFEHLE = [
  new SlashCommandBuilder()
    .setName('ticket')
    .setDescription('Ticket-System')
    // Bewusst ohne setDefaultMemberPermissions: Das Team hat nicht unbedingt „Server verwalten“.
    // Die Rechte prüft der Bot selbst (Team-/Admin-Rolle).
    .addSubcommand((sub) =>
      sub
        .setName('setup')
        .setDescription('Ticket-Panel posten bzw. aktualisieren')
        .addBooleanOption((o) => o.setName('aufraeumen').setDescription('Kanal vorher leeren und neu posten').setRequired(false))
    )
    .addSubcommand((sub) => sub.setName('closerequest').setDescription('Ersteller fragen, ob das Ticket geschlossen werden darf'))
    .addSubcommand((sub) =>
      sub
        .setName('assign')
        .setDescription('Ticket einem anderen Teammitglied zuweisen')
        .addUserOption((o) => o.setName('user').setDescription('Teammitglied').setRequired(true))
    ),

  new SlashCommandBuilder()
    .setName('rating')
    .setDescription('Support-Bewertungen')
    .addSubcommand((sub) =>
      sub
        .setName('stats')
        .setDescription('Bewertungs-Statistik anzeigen')
        .addUserOption((o) => o.setName('user').setDescription('Nur für dieses Teammitglied').setRequired(false))
    ),

  new SlashCommandBuilder()
    .setName('info')
    .setDescription('Infokarte im Infos-Kanal posten bzw. aktualisieren')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addBooleanOption((o) => o.setName('aufraeumen').setDescription('Kanal vorher leeren und neu posten').setRequired(false)),

  new SlashCommandBuilder()
    .setName('rollen')
    .setDescription('Benachrichtigungs-Rollen-Nachricht aktualisieren')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  new SlashCommandBuilder()
    .setName('vcname')
    .setDescription('Deinen eigenen Talk umbenennen')
    .addStringOption((o) => o.setName('name').setDescription('Neuer Name').setRequired(true)),
  new SlashCommandBuilder().setName('vclock').setDescription('Deinen eigenen Talk sperren / entsperren'),
  new SlashCommandBuilder()
    .setName('vcowner')
    .setDescription('Deinen eigenen Talk an jemand anderen übergeben')
    .addUserOption((o) => o.setName('user').setDescription('Neuer Owner').setRequired(true)),
  new SlashCommandBuilder()
    .setName('vcpassword')
    .setDescription('Passwort für deinen eigenen Talk setzen („aus“ entfernt es)')
    .addStringOption((o) => o.setName('passwort').setDescription('Passwort oder „aus“').setRequired(true)),
  new SlashCommandBuilder()
    .setName('vcjoin')
    .setDescription('Einem Talk mit Passwort beitreten')
    .addStringOption((o) => o.setName('passwort').setDescription('Passwort des Talks').setRequired(true)),
  new SlashCommandBuilder()
    .setName('vckick')
    .setDescription('Jemanden aus deinem eigenen Talk werfen')
    .addUserOption((o) => o.setName('user').setDescription('Wer soll raus?').setRequired(true))
].map((b) => b.toJSON());
