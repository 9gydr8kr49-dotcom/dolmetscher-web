// Nur Zeiten und Messwerte, nie Gesprochenes. Übersteht auch einen Absturz.
const $ = id => document.getElementById(id)
const lines = (localStorage.getItem('protokoll') ?? '').split('\n').filter(Boolean).slice(-300)
export function log(text) {
  lines.push(`${new Date().toTimeString().slice(0, 8)} ${text}`)
  localStorage.setItem('protokoll', lines.join('\n'))
}
export const lastLines = count => lines.slice(-count).join('\n')
export async function copyLog() {
  const text = lines.join('\n')
  try {
    await navigator.clipboard.writeText(text)
    $('copy').textContent = 'Kopiert, jetzt im Chat einfügen'
  } catch {
    $('log').textContent = text
    $('log').hidden = false
    getSelection().selectAllChildren($('log'))
    $('copy').textContent = 'Text ist markiert, bitte kopieren'
  }
  setTimeout(() => { $('copy').textContent = 'Protokoll kopieren' }, 4000)
}
