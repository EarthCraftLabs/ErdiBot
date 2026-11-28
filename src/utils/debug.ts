
let debugMode = process.env.DEBUG_MODE === 'true';

export function getDebugMode(): boolean {
  return debugMode;
}

export function setDebugMode(enabled: boolean): boolean {
  debugMode = enabled;
  console.log(`🔧 Debug-Mode ${enabled ? 'aktiviert' : 'deaktiviert'}`);
  return debugMode;
}

export function addDebugBanner(content: string): string {
  if (!debugMode) return content;
  return '```diff\n- ⚠️ BOT IM TEST-MODUS - BITTE IGNORIEREN ⚠️\n- Diese Nachricht ist nur ein Test. Keine Aktion erforderlich.\n```\n' + content;
}
