// Die Oberfläche. Es gibt nur eine Ansicht, die immer genau eine Aufgabe zeigt.
export const $ = id => document.getElementById(id)
const steps = ['Laden', 'Mikrofon', 'Stimme']

/** step: 0 bis 2 während der Einrichtung, sonst weglassen. orb: 'hören' | 'ich' | 'partner' | 'laut' | 'gut' | 'warnung' */
export function show({ step, title, detail = '', text = '', orb = '', progress, main, more, list = false, choose = false }) {
  $('steps').hidden = step === undefined
  if (step !== undefined) {
    $('steps').replaceChildren(...steps.map((name, i) => {
      const item = document.createElement('li')
      item.textContent = i < step ? `✓ ${name}` : name
      item.className = i < step ? 'done' : i === step ? 'now' : ''
      if (i === step) item.setAttribute('aria-current', 'step')
      return item
    }))
  }
  document.body.classList.toggle('talk', list)
  $('title').textContent = title
  $('detail').textContent = detail
  $('text').textContent = text
  $('orb').className = orb
  $('orb').hidden = !orb
  $('progress').hidden = progress === undefined
  if (progress !== undefined) $('progress').value = progress
  $('list').hidden = !list
  $('choice').hidden = !choose
  button($('main'), main)
  button($('more'), more)
}

function button(element, choice) {
  element.hidden = !choice
  if (!choice) return
  element.textContent = choice[0]
  element.onclick = choice[1]
}

/** Zeigt laufend, wie laut es am Mikrofon ist. Das iPhone liefert leise Werte, deshalb logarithmisch. */
export function level(value) {
  const share = Math.min(1, Math.max(0, (Math.log10(value + 1e-6) + 4) / 2.5))
  $('orb').style.setProperty('--level', share.toFixed(2))
}

export function bubble({ who, text, translated }) {
  const entry = document.createElement('li'), small = document.createElement('small'), first = document.createElement('p'), second = document.createElement('p')
  entry.className = who
  small.textContent = who === 'ich' ? 'Du' : 'Gegenüber'
  first.textContent = text
  second.textContent = translated
  entry.append(small, first, second)
  $('list').append(entry)
  while ($('list').children.length > 40) $('list').firstChild.remove()
  $('list').scrollTop = $('list').scrollHeight
}
