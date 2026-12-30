// One word for one thing, in every language: the game's own words, and what each is called. No one but us reads a
// translation before players do, so a sentence that says "signal" some other way is found here
// (messages.test.mjs; docs/agents/languages.md has the words to use, and why).
//
// [English, and per language what a sentence with it must have]. Only words that stand for one thing: "line" alone can
// be a line's end or its track ("two lines cross"), "points" is a switch in rail words, "car" a wagon.
export const GLOSSARY = [
  [/\bsignals?\b(?! box)/i, { de: /signal/i, fr: /signa(l|ux)/i, es: /señal/i }],
  [/\bsignal box(es)?\b/i, { de: /stellwerk/i, fr: /postes? d'aiguillage/i, es: /puestos? de señales/i }],
  [/\b(switch|switches|(?<!via )points)\b(?! (graphics|them|\w+ off)\b)/i, { de: /weiche/i, fr: /aiguillage/i, es: /desvío/i }],
  [/\bpassing loops?\b/i, { de: /ausweichgleis/i, fr: /voies? d'évitement/i, es: /apartadero/i }],
  [/\bsiding\b/i, { de: /nebengleis/i, fr: /voie de garage/i, es: /vía lateral/i }],
  [/\bwagons?\b/i, { de: /wagen/i, fr: /wagon|train/i, es: /vag(ón|ones)/i }],
  [/(?<!(winding|fire) )\bengine\b(?! driver)/i, { de: /lok/i, fr: /locomotive|celle|remise|express/i, es: /locomotora|cochera|la del/i }],
  [/\b(crane) (loads|until|till)|under the crane\b/i, { de: /kran/i, fr: /grue/i, es: /grúa/i }],
  [/\bbreakdown crane\b/i, { de: /kranzug/i, fr: /train-grue/i, es: /tren grúa/i }],
  [/\broute\b/i, { de: /route/i, fr: /itinéraire/i, es: /ruta/i }],
  [/\b(this line|the line is|its line|new line)\b/i, { de: /linie/i, fr: /ligne/i, es: /línea/i }],
  [/\bharbour\b/i, { de: /hafen/i, fr: /port/i, es: /puerto/i }],
  [/\bwarehouses?\b/i, { de: /lagerh(aus|äuser)/i, fr: /entrepôt/i, es: /almac(én|enes)/i }],
  [/\bschool\b(?! bus)/i, { de: /schule/i, fr: /école/i, es: /escuela/i }],
  [/\bworkshop\b/i, { de: /werkstatt/i, fr: /atelier/i, es: /taller/i }],
  [/\bpower station\b/i, { de: /kraftwerk/i, fr: /centrale/i, es: /central/i }],
  [/\bresearch\b/i, { de: /forsch/i, fr: /recherche/i, es: /investiga/i }],
  [/\bmap\b(?! seed)/i, { de: /karte/i, fr: /carte/i, es: /mapa/i }],
  [/\bgoals?\b/i, { de: /ziel/i, fr: /objectif/i, es: /objetivo/i }],
  [/\bindustr(y|ies)\b/i, { de: /industrie/i, fr: /industrie/i, es: /industria/i }],
  [/\brack\b/i, { de: /zahnrad/i, fr: /crémaillère/i, es: /cremallera/i }],
  [/\bplanks\b/i, { de: /brett/i, fr: /planches/i, es: /tablones/i }],
  [/\bCloud save\b/, { de: /Cloud-Speicher/, fr: /Sauvegarde en ligne/, es: /Guardado en la nube/ }],
];

/** The sentences of a language that say one of the game's words another way: ["word: English → translation", …]. */
export function otherWords(language) {
  const out = [];
  for (const [en, entry] of Object.entries(language.text)) {
    // (Without its {names} and its note to the translator.)
    const words = en.split("||")[0].replace(/\{\w+\}/g, "…");
    const said = typeof entry === "string" ? entry : Object.entries(entry).filter(([k]) => k !== "by").map(([, v]) => v).join(" / ");
    // (Without the places a long word may break: "Spielzeug\u00adwerkstatt".)
    const plain = said.replace(/\u00ad/g, "");
    for (const [word, by] of GLOSSARY) if (word.test(words) && by[language.code] && !by[language.code].test(plain)) out.push(`${word.source}: ${en} → ${said}`);
  }
  return out;
}
