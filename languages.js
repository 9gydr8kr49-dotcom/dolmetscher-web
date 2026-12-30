// Alles, was von einer Sprache abhängt, steht nur hier. Eine neue Sprache ist ein neuer Eintrag und ihre Modelle:
//   mine, theirs  Weg vom Hören zum Text: erst die Sprache, die gehört wird, dann die Übersetzungsmodelle (mt-…). Die gibt
//                 es nur von und nach Englisch, deshalb läuft alles darüber.
//   sample        damit prüft sich die nachgebildete Stimme (<sprache>-….onnx) selbst
export const mother = 'de'
export const languages = {
  es: { name: 'Spanisch', mine: ['de', 'de-en', 'en-es'], theirs: ['es', 'es-en', 'en-de'], sample: '¡Hola! Esta es mi voz, y ahora puedo hablar español contigo.' },
  en: { name: 'Englisch', mine: ['de', 'de-en'], theirs: ['en', 'en-de'], sample: 'Hello! This is my voice, and now I can speak English with you.' },
}
const place = 'sprache', stored = () => { try { return localStorage.getItem(place) } catch {} }
export const code = languages[stored()] ? stored() : 'es'
export const partner = { code, ...languages[code] }
export function choose(next) { localStorage.setItem(place, next); location.reload() }

/** Diese Übersetzungsmodelle braucht das Sprachpaar. */
export const pairs = ({ mine, theirs }) => [...new Set([...mine.slice(1), ...theirs.slice(1)])]
/** Gehört die Datei zu einem Sprachpaar? Was für alle Sprachen gilt, gehört immer dazu. */
export function needed(file, one = partner) {
  if (file.startsWith('mt-')) return pairs(one).includes(file.slice(3, 8))
  const [language] = file.split('-')
  return !languages[language] || language === one.code
}
