/**
 * The few sentences said before the game's language is in (`startLanguage`, choose.ts), or when it never will be: the
 * loading bar's name, the game's scripts or models not fetched, a browser with no 3D. Each language's are here, small,
 * as a language's file can't be waited for: the boot guard (src/boot-guard.ts) is a script of its own in the page's
 * <head>, with this in it, so nothing is imported here.
 *
 * The language is picked as choose.ts's `pickLanguage` picks it: early.test.ts holds the two together.
 */

/** The languages offered to players (choose.ts's `offered`): one set there is set here too. */
export const OFFERED_EARLY: readonly string[] = ["en", "de", "fr", "es"];
/** Those taken from the browser, unasked (choose.ts's `byBrowser`): the same. */
export const BY_BROWSER_EARLY: readonly string[] = ["en"];

const WORDS = {
  en: {
    loading: "Loading",
    noGame: "Couldn't fetch the game. Check the connection, then try again.",
    tapToReload: "Tap to reload",
    noToys: "Couldn't fetch the toys. Check the connection, then try again.",
    tryAgain: "Try again",
    no3d: "Woodrail needs 3D graphics",
    no3dHow: "Your browser couldn't start them. Turn on hardware acceleration (graphics acceleration) in your browser's settings, or try another browser, then reload.",
    reload: "Reload",
  },
  de: {
    loading: "Lädt",
    noGame: "Das Spiel konnte nicht geladen werden. Prüfe die Verbindung und versuche es noch einmal.",
    tapToReload: "Zum Neuladen antippen",
    noToys: "Das Spielzeug konnte nicht geladen werden. Prüfe die Verbindung und versuche es noch einmal.",
    tryAgain: "Nochmal versuchen",
    no3d: "Woodrail braucht 3D-Grafik",
    no3dHow: "Dein Browser konnte sie nicht starten. Schalte in den Einstellungen des Browsers die Hardwarebeschleunigung (Grafikbeschleunigung) ein, oder nimm einen anderen Browser, und lade dann neu.",
    reload: "Neu laden",
  },
  fr: {
    loading: "Chargement",
    noGame: "Impossible de charger le jeu. Vérifie la connexion, puis réessaie.",
    tapToReload: "Touche pour recharger",
    noToys: "Impossible de charger les jouets. Vérifie la connexion, puis réessaie.",
    tryAgain: "Réessayer",
    no3d: "Woodrail a besoin de la 3D",
    no3dHow: "Ton navigateur n'a pas pu la démarrer. Active l'accélération matérielle (ou graphique) dans les réglages du navigateur, ou essaie un autre navigateur, puis recharge la page.",
    reload: "Recharger",
  },
  es: {
    loading: "Cargando",
    noGame: "No se ha podido cargar el juego. Comprueba la conexión y vuelve a intentarlo.",
    tapToReload: "Toca para recargar",
    noToys: "No se han podido cargar los juguetes. Comprueba la conexión y vuelve a intentarlo.",
    tryAgain: "Reintentar",
    no3d: "Woodrail necesita gráficos 3D",
    no3dHow: "Tu navegador no ha podido iniciarlos. Activa la aceleración por hardware (o de gráficos) en los ajustes del navegador, o prueba con otro navegador, y recarga la página.",
    reload: "Recargar",
  },
};

export type EarlyCode = keyof typeof WORDS;
export type EarlyWords = (typeof WORDS)["en"];

const has = (code: string): code is EarlyCode => Object.hasOwn(WORDS, code);

/** `pickLanguage`'s order: the link's, the player's choice, the browser's, English. One with no words here is English. */
export function pickEarly(link: string | null, saved: string | null, browser: readonly string[], offered: readonly string[] = OFFERED_EARLY, byBrowser: readonly string[] = BY_BROWSER_EARLY): EarlyCode {
  if (link !== null && has(link)) return link;
  // (The pseudo-language, for testing: its link wins too, and it's in English here.)
  if (link === "xx") return "en";
  if (saved !== null && has(saved) && offered.includes(saved)) return saved;
  for (const code of browser.map((b) => b.toLowerCase().split("-")[0])) if (has(code) && offered.includes(code) && byBrowser.includes(code)) return code;
  return "en";
}

/** The early sentences in the player's language, and its code (for the `lang` of what says them). Never throws. */
export function earlyWords(win: Window = window): { code: EarlyCode; words: EarlyWords } {
  let link: string | null = null;
  let saved: string | null = null;
  try {
    link = new URLSearchParams(win.location.search).get("lang");
    saved = win.localStorage.getItem("woodrail.language");
  } catch {
    // no storage: the link's or the browser's
  }
  const code = pickEarly(link, saved, win.navigator?.languages ?? []);
  return { code, words: WORDS[code] };
}
