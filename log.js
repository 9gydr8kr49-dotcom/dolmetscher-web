// Nur Zeiten und Messwerte, nie Gesprochenes. Übersteht auch einen Absturz.
const $ = id => document.getElementById(id)
const lines = (localStorage.getItem('protokoll') ?? '').split('\n').filter(Boolean).slice(-120)
export function log(text) {
  lines.push(`${new Date().toTimeString().slice(0, 8)} ${text}`)
  localStorage.setItem('protokoll', lines.join('\n'))
}
export const lastLines = count => lines.slice(-count).join('\n')
export async function copyLog() {
  $('log').textContent = lines.join('\n')
  try { await navigator.clipboard.writeText(lines.join('\n')); $('copy').textContent = 'Kopiert' } catch { getSelection().selectAllChildren($('log')) }
}
