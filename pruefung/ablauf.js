// Spielt die ganze Bedienung mit den echten Modellen durch: Einrichten, Gespräch, zurück, neu aufnehmen, AirPods heraus und
// hinein, andere App, Neustart, andere Sprache. Geprüft wird je Satz, wer erkannt wurde und wo der Ton wirklich herauskam.
//   node ablauf.js <port> <ordner mit probe.raw, ich0.raw …, es1.raw …, en1.raw …>   WEB=<ordner> prüft eine andere Fassung
// Nachgebildet sind Regeln und Fehler, die am iPhone gesehen wurden (iphone.js). Nicht nachgebildet: Rechenzeit und
// Speichergrenze des iPhones, Klang der AirPods, Anrufe, und was Safari sonst noch tut, ohne dass es je im Protokoll stand.
const { chromium } = require('playwright'), fs = require('fs'), path = require('path')
/** Was in den Aufnahmen des Gegenübers gesagt wird. */
const texts = {
  "es1": "Las familias hebreas pasaban la mayor parte de su tiempo al aire libre.",
  "es2": "El paciente había estado en Nigeria, donde hubo algunos casos de Ébola.",
  "es3": "Según los expertos, la explosión que generó la colisión fue masiva.",
  "es4": "Los primeros casos de la enfermedad durante esta temporada se registraron hacia fines de julio.",
  "es5": "El agua fluye encima del dique en un tramo que tiene un ancho de 100 pies.",
  "es6": "A mí me pareció que eso no tenía sentido, definitivamente no fue justo.",
  "es7": "Aún intentan establecer cuán importante fue el impacto y de qué modo afectará al planeta.",
  "es8": "La policía manifestó que el cadáver parecía haber estado allí alrededor de un día.",
  "es9": "Los españoles dieron inicio a la etapa de colonización, que se extendió por tres siglos.",
  "en1": "Every morning I get up at six o'clock and make a cup of coffee.",
  "en2": "When the weather is nice, I walk along the beach before I go to work.",
  "en3": "The people in our town are friendly, and most of them have known each other for many years.",
  "en4": "Last summer my brother came to visit us with his two children, who had never seen the ocean before.",
  "en5": "They were so excited that they ran straight into the water with their shoes on.",
  "en6": "In the evening we cooked dinner together and talked about the old days.",
  "en7": "If I had more time, I would travel to another country every year.",
  "en8": "But for now I am happy with my work, my family and my little house.",
  "en9": "Next week I will start a new course, because I want to learn how to paint.",
  "en10": "It is never too late to try something new.",
  "en11": "Thank you for listening to my story."
}
/** Mindestens so viele Wörter müssen von den Sätzen mit Denkpause ankommen, sonst fehlt der Teil danach. */
const parts0 = { denk0: 5, denk1: 6, denk2: 6 }
const words = t => t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean)
const [port, clips] = process.argv.slice(2), read = name => fs.readFileSync(path.join(clips, `${name}.raw`)).toString('base64')
;(async () => {
  const server = require('./server.js')(+port), browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] })
  const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage()
  page.on('pageerror', e => console.log('ERR', e.message))
  await page.addInitScript(fs.readFileSync(path.join(__dirname, 'iphone.js'), 'utf8'))
  const begin = Date.now(), results = []
  let name = '', ich = 0
  const at = () => ((Date.now() - begin) / 1000).toFixed(0).padStart(4), wait = s => page.waitForTimeout(s * 1000)
  const check = (good, text) => { results.push([name, good, text]); console.log(`${at()} ${good ? 'ok    ' : 'FEHLER'} ${name}: ${text}`) }
  const title = () => page.textContent('#title'), screen = async (text, s = 60) => { await page.waitForFunction(t => document.querySelector('#title').textContent.match(t), text, { timeout: s * 1000, polling: 50 }) }
  const tap = async text => { await page.waitForSelector(`button:visible:has-text("${text}")`, { timeout: 30000 }); await page.click(`button:visible:has-text("${text}")`) }
  const world = f => page.evaluate(f), protocol = () => page.evaluate(() => localStorage.getItem('protokoll') ?? '')
  const says = (clip, level = 0) => page.evaluate(([c, l]) => welt.sagt(c, l), [read(clip), level])
  const lines = text => text.split('\n').filter(l => / (ich|partner) \(ich /.test(l))
  /** Ein Satz: Wird er der richtigen Person zugeordnet, und kommt die Übersetzung am richtigen Ort heraus? */
  async function turn(who, clip, level, place = who === 'ich' ? 'laut' : 'ohr', least = 0.8) {
    const shown = () => page.evaluate(() => [...document.querySelectorAll('#list li p:nth-of-type(1)')].map(p => p.textContent)), old = (await shown()).length
    const before = lines(await protocol()).length, played = await page.evaluate(() => welt.gespielt.length), t = Date.now()
    await says(clip, level)
    const spoken = Date.now()
    let found = []
    for (let i = 0; i < 200 && !found.length; i++) { await wait(0.1); found = lines(await protocol()).slice(before) }
    // Fertig ist es erst, wenn zwei Sekunden lang nichts mehr nachkommt.
    for (let quiet = 0, i = 0; quiet < 20 && i < 300; i++) { await wait(0.1); quiet = /höre zu/.test(await title()) && !/Jemand/.test(await page.textContent('#detail')) ? quiet + 1 : 0 }
    found = lines(await protocol()).slice(before)
    const sound = (await page.evaluate(n => welt.gespielt.slice(n), played)).filter(p => p.laut > 0.01), where = [...new Set(sound.map(p => p.wo))]
    const seconds = sound.reduce((s, p) => s + p.dauer, 0), as = [...new Set(found.map(l => l.match(/ (ich|partner) \(/)[1]))]
    check(as.join() === who && where.join() === place && seconds > least, `${who} ${clip} → erkannt als ${as.join('+') || 'niemand'}, Ton ${where.join('+') || 'keiner'} ${seconds.toFixed(1)} s, nach ${found.length ? ((Date.now() - spoken) / 1000 - seconds - 2).toFixed(1) : '–'} s ${found[0]?.match(/\(ich [^)]*\)/)?.[0] ?? ''}`)
    const heard = (await shown()).slice(old)
    if (process.env.LOG) for (const l of found) console.log(`     ${l.replace(/, running$/, '')}`)
    if (texts[clip]) { const all = words(heard.join(' ')), want = words(texts[clip]), got = want.filter(w => all.includes(w)).length / want.length; check(heard.length === 1 && got >= 0.75, `${clip}: ${Math.round(got * 100)} % der Wörter, ${heard.length} Satz${heard.length === 1 && got >= 0.95 ? '' : `: ${heard.join(' | ')}`}`) }
    else if (who === 'ich') check(heard.length === 1 && words(heard.join(' ')).length >= (parts0[clip] ?? 1), `${clip}: ${heard.length} Satz: ${heard.join(' | ')}`)
    if (as.join() !== who || where.join() !== place || seconds <= least) console.log((await protocol()).split('\n').slice(-16).join('\n'))
  }
  const me = place => turn('ich', `ich${ich++ % 12}`, 0, place)
  async function record(again) {
    name += again ? ', neu aufnehmen' : ''
    await tap('Los geht’s'); await screen(/Lies das laut/, 30)
    says('probe').catch(() => {})
    await screen(/Fertig/, 40); await world(() => welt.still())
    await screen(/Stimme ist fertig/, 200)
    const n = await page.evaluate(() => welt.gespielt.length)
    await tap('Anhören'); await screen(/Hast du dich gehört/, 60)
    const wo = await page.evaluate(n => [...new Set(welt.gespielt.slice(n).filter(p => p.laut > .01).map(p => p.wo))].join('+'), n)
    check(wo === 'laut', `Hörprobe kam aus: ${wo || 'nichts'}`)
    await tap('Ja, weiter'); await screen(/Bereit/)
  }
  async function talk(alone) {
    await tap('Gespräch starten')
    if (alone) await tap('Ohne AirPods starten')
    try { await screen(/höre zu/, 25); check(true, 'Gespräch läuft'); await wait(0.8) } catch { check(false, `Gespräch startet nicht: „${await title()}“`); throw new Error('nicht gestartet') }
  }
  const end = async () => { await tap('Gespräch beenden'); await screen(/Bereit/) }
  const only = process.env.NUR?.split(',')
  async function part(text, work) {
    name = text
    try { await work() } catch (e) {
      check(false, `abgebrochen: ${e.message.split('\n')[0].slice(0, 160)}, Bild „${await title()}“`)
      await page.screenshot({ path: `/tmp/ablauf-${results.length}.png` })
      console.log((await protocol()).split('\n').slice(-12).join('\n'))
      await world(() => { welt.still(); welt.stur = 0; welt.sehrstur = false }); await page.reload(); await screen(/Bereit|Hört das iPhone|Jetzt deine/, 120).catch(() => {})
    }
  }

  await page.goto(`http://localhost:${port}/`)
  await part('Einrichten', async () => {
    await tap('Herunterladen'); await screen(/Hört das iPhone/, 180)
    await tap('Mikrofon testen'); await screen(/Sag jetzt/, 20); says('ich0'); await screen(/höre dich/, 15); await world(() => welt.still())
    await record()
  })
  // So scheiterte Prototyp 18: Das Mikrofon folgte dem Ausgang auf die AirPods, das Gegenüber war kaum noch zu hören.
  async function folgen(art, weg) {
    await world(() => { welt.weg(); welt.da() })
    await page.evaluate(a => { welt.folgt = a; welt.oeffnen = 500; welt.offen = null; localStorage.removeItem('tonweg-19') }, art)
    await page.reload(); await screen(/Bereit/, 120)
    await page.evaluate(a => { welt.folgt = a; welt.oeffnen = 500; welt.freigabe = true }, art)
    for (const zweites of process.env.KURZ ? [true] : [false, true]) {
      if (zweites) await world(() => { welt.weg(); welt.da() })
      const t = Date.now(); await talk(); const s = (Date.now() - t) / 1000 - 0.8, used = await page.evaluate(() => localStorage.getItem('tonweg-19'))
      check(used === weg, `Tonweg „${used}“, erwartet „${weg}“`)
      check(s < (zweites && !process.env.KURZ ? 6 : 14), `${zweites ? 'Zweiter' : 'Erster'} Start nach ${s.toFixed(1)} s`)
      for (let k = zweites ? 4 : 1; k <= (zweites ? 5 : 3); k++) { await me(); await turn('partner', `es${k}`, -26) }
      if (zweites) await turn('partner', 'lang', -26, 'ohr', 15)
      if (zweites) {
        // Vortrag: vier Sätze mit kurzen Pausen. Kein Satz darf fehlen.
        const shown = () => page.evaluate(() => [...document.querySelectorAll('#list li p:nth-of-type(1)')].map(p => p.textContent)), old = (await shown()).length, clips = ['es6', 'es7', 'es8', 'es9'], n = await page.evaluate(() => welt.gespielt.length)
        for (const c of clips) { await says(c, -26); await wait(0.9) }
        for (let q = 0, i = 0; q < 30 && i < 400; i++) { await wait(0.1); q = /höre zu/.test(await title()) && !/Jemand/.test(await page.textContent('#detail')) ? q + 1 : 0 }
        const all = words((await shown()).slice(old).join(' ')), got = clips.map(c => { const want = words(texts[c]); return Math.round(want.filter(w => all.includes(w)).length / want.length * 100) })
        const s = (await page.evaluate(n => welt.gespielt.slice(n).filter(p => p.laut > .01 && p.wo === 'ohr'), n)).reduce((a, p) => a + p.dauer, 0)
        check(got.every(g => g >= 75) && s > 6, `Vortrag: ${got.join(', ')} % der Wörter je Satz, ${s.toFixed(1)} s im Ohr`)
      }
      await end()
    }
    await page.evaluate(() => { welt.folgt = ''; welt.oeffnen = 120; localStorage.removeItem('tonweg-19') }); await page.reload(); await screen(/Bereit/, 120)
  }
  // Ohne Einrichtung sind alle weiteren Abläufe sinnlos und kosten nur Wartezeit.
  if (results.some(r => !r[1])) { console.log('ERGEBNIS: Einrichten gescheitert'); await browser.close(); return server.close() }
  const parts = {
    a: ['Gespräch im Wechsel', async () => { await talk(); for (let k = 1; k <= 6; k++) { await me(); await turn('partner', `es${k}`, -26) } await end() }],
    // So scheiterte Prototyp 15 am iPhone: eigene Stimme nur mäßig ähnlich, danach ein viel leiseres Gegenüber.
    m: ['Eigene Stimme klingt anders als beim Einrichten', async () => { for (const [mine, other] of [['hart4', 'es5'], ['ich8', 'es6'], ['hart0', 'es7'], ['ich2', 'es8']]) { await talk(); await turn('ich', mine, 0); await turn('partner', other, -34); await turn('ich', mine, 0); await end() } }],
    n: ['Langer Text am Stück', async () => { await talk(); await me(); await turn('partner', 'lang', -26, 'ohr', 15); await me(); await end() }],
    o: ['Umschalten wird nur gemeldet', async () => { await talk(); await world(() => { welt.luege = 1 }); await turn('ich', 'ich3', 0, 'ohr,laut'); await me(); await end() }],
    // So scheiterte Prototyp 17 am iPhone: Safari sprang nach jedem Öffnen und jedem Umschalten auf das AirPods-Mikrofon.
    p: ['Mikrofon springt ständig auf die AirPods', async () => {
      await world(() => { welt.weg(); welt.da(); welt.sprung = true; welt.oeffnen = 700 })
      const t = Date.now(); await talk(); const start = (Date.now() - t) / 1000 - 0.8
      check(start < 4, `Start nach ${start.toFixed(1)} s`)
      const opened = await page.evaluate(() => welt.mikrofone)
      for (let k = 1; k <= 4; k++) { await me(); await turn('partner', `es${k}`, -8) }
      const again = await page.evaluate(() => welt.mikrofone) - opened
      check(again === 0, `Mikrofon im Gespräch ${again}-mal neu geöffnet`)
      await end(); await world(() => { welt.sprung = false; welt.oeffnen = 120; welt.weg(); welt.da() })
    }],
    q: ['Mikrofon springt und verstummt', async () => {
      await world(() => { welt.weg(); welt.da(); welt.oeffnen = 700 }); await talk()
      await world(() => { welt.sprung = 'stumm' }); await me(); await wait(4); await turn('partner', 'es5', -8); await me()
      await end(); await world(() => { welt.sprung = false; welt.oeffnen = 120; welt.weg(); welt.da() })
    }],
    r: ['Mikrofon springt mitten im Satz, Gegenüber leise', async () => {
      await talk(); await world(() => { welt.sprung = true; setTimeout(() => welt.rein(true), 2500) }); await turn('partner', 'es6', -12)
      for (const [clip, level] of [['es7', -14], ['es8', -20]]) { await turn('partner', clip, level); await me() }
      await end(); await world(() => { welt.sprung = false; welt.weg(); welt.da() })
    }],
    t: ['Mikrofon folgt dem Ausgang (immer)', async () => folgen('immer', 'wechsel')],
    u: ['Mikrofon folgt dem Ausgang (fest)', async () => folgen('fest', 'gewählt')],
    v: ['Mikrofon folgt dem Ausgang (offen)', async () => folgen('offen', 'offen')],
    s: ['Denkpause mitten im eigenen Satz', async () => { await talk(); await turn('ich', 'ich6', 0); for (let k = 0; k < 3; k++) { await turn('ich', `denk${k}`, 0); await turn('partner', `es${k + 1}`, -26) } await end() }],
    b: ['Gegenüber redet zuerst', async () => { await talk(); await turn('partner', 'es7', -14); await turn('partner', 'es8', -26); await me(); await me(); await end() }],
    c: ['Zurück und sofort wieder', async () => { for (let i = 0; i < 3; i++) { await talk(); await me(); await end() } await talk(); await turn('partner', 'es1', -26); await end() }],
    d: ['Mikrofon stur bei den AirPods', async () => { await world(() => { welt.weg(); welt.da(); welt.stur = 5 }); await talk(); await turn('partner', 'es2', -26); await me(); await end() }],
    l: ['AirPods-Mikrofon lässt sich nicht abwählen', async () => { await world(() => { welt.weg(); welt.da(); welt.stur = 1e9; welt.sehrstur = true }); await talk(); await me(); await turn('partner', 'es3', -10); await end(); await world(() => { welt.stur = 0; welt.sehrstur = false; welt.weg(); welt.da() }) }],
    e: ['AirPods heraus und hinein im Menü', async () => { await world(() => { welt.spaet = 2500; welt.raus() }); await wait(1); await world(() => welt.rein(true)); await wait(0.3); await talk(); await me(); await turn('partner', 'es3', -26); await end(); await world(() => { welt.spaet = 0 }) }],
    f: ['AirPods erst nach dem Start eingesetzt', async () => { await world(() => welt.raus()); await tap('Gespräch starten'); await screen(/Setz deine AirPods/, 15); await world(() => welt.rein(true)); await screen(/höre zu/, 25); await wait(1); await me(); await turn('partner', 'es4', -26); await end() }],
    g: ['AirPods mitten im Gespräch', async () => { await talk(); await turn('partner', 'es5', -26); await world(() => welt.raus()); await wait(2); await turn('partner', 'es6', -26, 'laut'); await world(() => welt.rein(true)); await wait(6); await turn('partner', 'es7', -26); await me(); await end() }],
    h: ['Andere App und zurück', async () => { await talk(); await me(); await world(() => welt.weg()); await wait(1); await world(() => welt.da()); await tap('Weiter sprechen'); await screen(/höre zu/, 20); await wait(1); await turn('partner', 'es8', -26); await me(); await end() }],
    i: ['Zurück', async () => { await tap('Stimme neu aufnehmen'); await record(true); await talk(); await me(); await turn('partner', 'es9', -26); await end() }],
    j: ['Seite neu geladen', async () => { await page.reload(); await screen(/Bereit/, 120); await talk(); await turn('partner', 'es1', -26); await me(); await end() }],
    k: ['Englisch', async () => { await page.selectOption('#language', 'en'); await wait(2); if (await page.isVisible('button:has-text("Herunterladen")')) await tap('Herunterladen'); await screen(/Bereit|Stimme ist fertig|Hört das iPhone/, 240); if (/Stimme ist fertig/.test(await title())) { await tap('Anhören'); await screen(/Hast du/, 60); await tap('Ja, weiter') } await talk(); await turn('ich', 'hart4', 0); await turn('partner', 'en9', -34); await turn('ich', 'hart0', 0); for (let k = 1; k <= 3; k++) { await turn('partner', `en${k}`, -30); await me() } await end() }],
  }
  for (const [key, [text, work]] of Object.entries(parts)) if (!only || only.includes(key)) for (let i = 0; i < (process.env.MAL || 1); i++) await part(text, work)
  const world2 = await page.evaluate(() => ({ v: welt.verstoesse, e: welt.ereignisse }))
  name = 'Regeln von Safari'; check(!world2.v.length, world2.v.join(', ') || 'eingehalten')
  const bad = results.filter(r => !r[1])
  console.log(`\nERGEBNIS: ${results.length - bad.length} von ${results.length} Prüfungen bestanden`)
  if (process.env.LOG) console.log(await protocol(), '\n', world2.e.join('\n'))
  await browser.close(); server.close()
})()
