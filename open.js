// Am Text erkennen, dass ein Satz noch weitergeht. Nur Wörter, mit denen kaum ein Satz endet.
const words = {
  de: 'und oder aber weil dass wenn ob sondern eine einen einem einer der dem den für zum zur im am beim vom von mein meine meinen sehr äh ähm öh hm',
  es: 'y o pero que porque si el la los las un una unos unas de del al en con por para mi tu su muy es son eh em pues',
  en: 'and or but because if the a an my our their very is whether to uh um er hmm',
}
const sets = Object.fromEntries(Object.entries(words).map(([k, v]) => [k, new Set(v.split(' '))]))
export function isOpen(text, language) {
  text = text.trim()
  // Die Erkennung setzt nur dann ein Satzzeichen, wenn der Satz für sie zu Ende ist.
  if (/\.\.\.$/.test(text) || !/[.!?]$/.test(text)) return true
  return !!sets[language]?.has(text.toLowerCase().match(/\p{L}+(?=\P{L}*$)/u)?.[0])
}

/** Füllwörter und Grüße. Liegt die Übersetzung im Ohr zurück, wird so etwas nur gezeigt und nicht gesprochen. */
const small = new Set('mhm hm uh um äh ähm eh em ah oh ja yes yeah si okay ok vale hello hi hallo hola bueno pues well'.split(' '))
export const isSmall = text => (text.toLowerCase().normalize('NFKD').match(/[\p{L}]+/gu) ?? []).every(w => small.has(w))

/** Vor diesen Wörtern beginnt ein neuer Gedanke. Dort lässt sich ein langer Satz teilen, ohne dass die Übersetzung leidet. */
const joints = {
  en: [/^(and|but|so|because|then|or)$/i, /^(i|you|he|she|it|we|they|that|this|there|then|if|when|the|i'm|it's|we're|you're|they're|that's|there's|don't|let's)$/i],
  de: [/^(und|aber|denn|oder|weil|dass)$/i, /^(ich|du|er|sie|es|wir|ihr|das|dann|wenn|man|der|die|dies)$/i],
  es: [/^(y|pero|porque|entonces|o|aunque)$/i, /^(yo|tú|él|ella|nosotros|ellos|eso|esto|si|cuando|el|la|los|las|no|me|se|te|lo|luego|es|está|hay)$/i],
}
export const isJoint = (words, i, language) => { const pair = joints[language], clean = w => (w ?? '').replace(/[^\p{L}']/gu, ''); return !!pair && pair[0].test(clean(words[i])) && pair[1].test(clean(words[i + 1])) }
