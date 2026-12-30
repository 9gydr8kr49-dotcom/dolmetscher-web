// Am Text erkennen, dass ein Satz noch weitergeht. Nur Wörter, mit denen kaum ein Satz endet.
const words = {
  de: 'und oder aber weil dass wenn ob sondern eine einen einem einer der dem den für zum zur im am beim vom von mein meine meinen sehr äh ähm öh hm',
  es: 'y o pero que porque si el la los las un una unos unas de del al en con por para mi tu su muy es son eh em pues',
  en: 'and or but because if the a an my our their very is whether to uh um er hmm',
}
// Wer so beginnt und noch kein Komma gesetzt hat, ist noch nicht beim Hauptsatz: „Wenn ich es schwingen lasse.“
const begins = {
  de: 'wenn weil dass ob obwohl während bevor nachdem als falls damit',
  en: 'if because although though while before after unless since when which who whose',
  es: 'si porque aunque mientras cuando antes después que como',
}
// „Aus einem Meter Höhe.“ kann der Anfang eines Satzes sein, „Mit Karte.“ ist eine ganze Antwort. Das zeigt erst die Stille danach.
const places = {
  de: 'mit von zu bei aus nach für seit durch',
  en: 'from with to at for by of than',
  es: 'desde con de para por a',
}
const maybe = Object.fromEntries(Object.entries(places).map(([k, v]) => [k, new Set(v.split(' '))]))
const starts = Object.fromEntries(Object.entries(begins).map(([k, v]) => [k, new Set(v.split(' '))]))
const sets = Object.fromEntries(Object.entries(words).map(([k, v]) => [k, new Set(v.split(' '))]))
/** `silent`: Danach ist es still, es folgen also keine weiteren Wörter. */
export function isOpen(text, language, silent = false) {
  text = text.trim()
  // Die Erkennung setzt nur dann ein Satzzeichen, wenn der Satz für sie zu Ende ist.
  if (/\.\.\.$/.test(text) || !/[.!?]$/.test(text)) return true
  const first = text.toLowerCase().match(/[\p{L}']+/gu) ?? [], at = /^(und|aber|also|and|but|so|y|pero)$/.test(first[0]) ? 1 : 0
  // Ein einzelnes Kürzel ist noch kein Satz, auch wenn die Erkennung einen Punkt setzt.
  if (!silent && first.length < 3 && /(^|\s)\p{Lu}{2,}[.?!]$/u.test(text)) return true
  if ((!/\?$/.test(text) || /^(if|wenn|falls|si)$/.test(first[at])) && !/[,;:]/.test(text) && first.length < 12 && (starts[language]?.has(first[at]) || !silent && maybe[language]?.has(first[at]))) return true
  return !!sets[language]?.has(text.toLowerCase().match(/\p{L}+(?=\P{L}*$)/u)?.[0])
}

/** Fehlt nur der Punkt oder steht dort ein Komma, ist das ein schwaches Zeichen: So hört die Erkennung auch manches Satzende. */
export const isBare = (text, language) => /[\p{L}\p{N}],?$/u.test(text.trim()) && !isOpen(text.trim().replace(/,$/, '') + '.', language, true)

/** Füllwörter und Grüße. Liegt die Übersetzung im Ohr zurück, wird so etwas nur gezeigt und nicht gesprochen. */
const small = new Set('mhm hm uh um äh ähm eh em ah oh ja yes yeah si okay ok vale hello hi hallo hola bueno pues well'.split(' '))
export const isSmall = text => (text.toLowerCase().normalize('NFKD').match(/[\p{L}]+/gu) ?? []).every(w => small.has(w))
