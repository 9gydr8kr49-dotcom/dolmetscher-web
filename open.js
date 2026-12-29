// Am Text erkennen, dass ein Satz noch weitergeht. Nur Wörter, mit denen kaum ein Satz endet.
const words = {
  de: 'und oder aber weil dass wenn ob sondern eine einen einem einer der dem den für zum zur im am beim vom von mein meine meinen sehr äh ähm öh hm',
  en: 'and or but because if the a an my our their very is whether to uh um er hmm',
}
const sets = Object.fromEntries(Object.entries(words).map(([k, v]) => [k, new Set(v.split(' '))]))
export function isOpen(text, language) {
  text = text.trim()
  // Die Erkennung setzt nur dann ein Satzzeichen, wenn der Satz für sie zu Ende ist.
  if (/\.\.\.$/.test(text) || !/[.!?]$/.test(text)) return true
  return sets[language].has(text.toLowerCase().match(/\p{L}+(?=\P{L}*$)/u)?.[0])
}
