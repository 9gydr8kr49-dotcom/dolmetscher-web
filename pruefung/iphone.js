// Läuft in der Seite, vor allem anderen: ahmt die Tonwege des iPhones mit AirPods nach, samt der Eigenheiten, die in den
// Protokollen vom Gerät zu sehen waren. Was hier nicht nachgebildet ist, steht im Kopf von ablauf.js.
(() => {
  const wait = ms => new Promise(r => setTimeout(r, ms)), now = () => performance.now()
  const w = window.welt = { airpods: true, ausgang: 'ohr', freigabe: false, stur: 0, spaet: 0, ereignisse: [], gespielt: [], verstoesse: [], mikrofone: 0, offen: null, oeffnen: 120, sprung: false, folgt: '' }
  const note = text => w.ereignisse.push(`${(now() / 1000).toFixed(1)} ${text}`)
  // `folgt` (Protokoll vom 31.12., WebKit-Quelltext): Das Mikrofon richtet sich nach dem Ausgang, und das der AirPods hört
  // das Gegenüber praktisch nicht. Welche Spielart das echte iPhone hat, ist offen, deshalb alle drei:
  //   'immer'    AirPods als Ausgang nehmen stets auch ihr Mikrofon mit. Ein festes iPhone-Mikrofon führt sonst zum Lautsprecher.
  //   'fest'     Ein festgehaltenes iPhone-Mikrofon bleibt auch dann an, ein nur übliches springt.
  //   'offen'    Nur ohne gewählten Ausgang laufen festes iPhone-Mikrofon und AirPods zusammen.
  let eigen, ziel, fern, spur, rauschen, stumm, schluessel = -1e9, schaltet = false, listeSeit = -1e9
  // Safari kann den Ausgang nur an Audio-Elementen wählen.
  delete AudioContext.prototype.setSinkId
  const Context = window.AudioContext
  if (!navigator.mediaDevices) Object.defineProperty(navigator, "mediaDevices", { value: new EventTarget() })
  const media = navigator.mediaDevices
  const change = () => { media.dispatchEvent(new Event('devicechange')); media.ondevicechange?.(new Event('devicechange')) }
  function raum() {
    if (eigen) return
    eigen = new Context(); ziel = eigen.createGain(); stumm = eigen.createGain(); ziel.connect(stumm)
    fern = eigen.createGain(); fern.connect(stumm)
    const b = eigen.createBuffer(1, eigen.sampleRate * 2, eigen.sampleRate), d = b.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() - .5) * .0009
    rauschen = eigen.createBufferSource(); rauschen.buffer = b; rauschen.loop = true; rauschen.connect(ziel); rauschen.start()
  }
  // Das AirPods-Mikrofon klingt wie am Telefon, hört mich gut und das Gegenüber fast nicht.
  const waehle = (me, art) => { me.art = art; me.kopf.gain.value = art === 'ma' || me.verloren ? 0 : 1; me.funk.gain.value = art === 'ma' && !me.verloren ? 0.05 : 0 }
  const nachAusgang = id => {
    const me = w.offen, los = !me || me.zustand !== 'live'
    if (!w.folgt || !w.airpods) return
    if (id === 'l') { w.ausgang = 'laut'; if (!los && !me.verloren) waehle(me, 'mi') }
    else if (id === 'o') { w.ausgang = 'ohr'; if (!los && !(w.folgt === 'fest' && me.fest)) waehle(me, 'ma') }
    else { w.ausgang = !me?.fest || w.folgt === 'offen' ? 'ohr' : 'laut'; if (!los && !me.fest) waehle(me, 'ma') }
    note(`Ausgang ${id || 'offen'} → ${w.ausgang}, ${me?.art}`)
    setTimeout(change, 200)
  }
  /** Wie im Protokoll vom 31.12.: Safari springt ohne Zutun auf das AirPods-Mikrofon, die Spur lebt weiter. */
  const springe = ms => setTimeout(() => { if (w.sprung && w.airpods && w.offen?.art === 'mi' && w.offen.zustand === 'live') { waehle(w.offen, 'ma'); if (w.sprung === 'stumm') { w.offen.funk.gain.value = 0; w.offen.verloren = true } note('Mikrofon springt auf die AirPods'); change() } }, ms)
  // --- Mikrofon ---
  media.getUserMedia = async ({ audio }) => {
    raum(); eigen.resume(); await wait(w.oeffnen)
    w.mikrofone++
    if (!w.freigabe) { w.freigabe = true; listeSeit = now() }
    const id = audio?.deviceId?.exact ?? audio?.deviceId
    if (id && !['mi', 'ma'].includes(id)) throw new DOMException('', 'OverconstrainedError')
    let art = w.airpods ? 'ma' : 'mi'
    if (id === 'mi') { art = 'mi'; if (w.airpods && w.stur > 0) { w.stur--; art = 'ma'; note('Safari gibt trotz Wahl das AirPods-Mikrofon') } }
    // Festgehalten wird nur, was beim Öffnen nicht ohnehin das übliche war.
    const vorher = w.offen?.zustand === 'live' || w.offen ? w.offen.art : w.folgt ? 'mi' : 'ma'
    // Ein neues Mikrofon nimmt dem alten den Ton weg und wählt den Ausgang neu.
    if (w.offen && w.offen.zustand === 'live') { w.offen.verloren = true; waehle(w.offen, w.offen.art) }
    const kopf = eigen.createGain(), aus = eigen.createMediaStreamDestination()
    const funk = eigen.createGain(), tief = eigen.createBiquadFilter(), hoch = eigen.createBiquadFilter()
    tief.type = 'lowpass'; tief.frequency.value = 3600; hoch.type = 'highpass'; hoch.frequency.value = 250
    stumm.connect(kopf).connect(aus)
    ;(w.folgt ? ziel : stumm).connect(tief).connect(hoch).connect(funk).connect(aus)
    const track = aus.stream.getAudioTracks()[0], me = w.offen = { fest: art === 'mi' && vorher !== 'mi', art, kopf, funk, zustand: 'live', verloren: false, track }
    waehle(me, art)
    const halt = track.stop.bind(track)
    Object.defineProperties(track, {
      label: { get: () => me.art === 'ma' ? 'AirPods Pro' : 'iPhone-Mikrofon' }, muted: { get: () => me.verloren }, readyState: { get: () => me.zustand },
      getSettings: { value: () => ({ deviceId: me.art }) }, stop: { value: () => { me.zustand = 'ended'; kopf.disconnect(); funk.disconnect(); halt() } },
    })
    w.ausgang = w.airpods ? 'ohr' : 'laut'
    note(`Mikrofon ${track.label}`)
    springe(500)
    return aus.stream
  }
  media.enumerateDevices = async () => {
    const name = w.freigabe ? x => x : () => '', da = w.airpods && now() - listeSeit > w.spaet
    const list = [{ kind: 'audioinput', deviceId: 'mi', label: name('iPhone-Mikrofon') }]
    if (w.airpods) list.push({ kind: 'audioinput', deviceId: 'ma', label: name('AirPods Pro') })
    // Das gerade übliche steht vorn.
    if (w.folgt && w.offen?.art === 'ma') list.reverse()
    if (w.freigabe) {
      list.push({ kind: 'audiooutput', deviceId: 'default', label: `Standard - ${w.ausgang === 'ohr' ? 'AirPods Pro' : 'Lautsprecher'}` }, { kind: 'audiooutput', deviceId: 'l', label: 'Lautsprecher' })
      if (da) list.push({ kind: 'audiooutput', deviceId: 'o', label: 'AirPods Pro' })
    }
    return list
  }
  try { let type = 'auto'; Object.defineProperty(navigator, 'audioSession', { value: { get type() { return type }, set type(t) { type = t; note(`Tonsitzung ${t}`); if (t === 'playback') w.stur = Math.min(w.stur, w.sehrstur ? w.stur : 0) } } }) } catch {}
  // --- Ausgang: nur kurz nach dem Ende eines freigeschalteten Stücks, nie zwei Wechsel zugleich ---
  document.addEventListener('ended', () => { schluessel = now() }, true)
  const play = HTMLMediaElement.prototype.play
  HTMLMediaElement.prototype.play = function () { this.onplaying ??= null; this.addEventListener('ended', () => { schluessel = now() }, { once: true }); return play.call(this) }
  HTMLMediaElement.prototype.setSinkId = async function (id) {
    if (id === 'default') w.verstoesse.push('Standard-Eintrag benutzt')
    if (now() - schluessel > 1000 && !navigator.userActivation?.isActive) throw new DOMException('A user gesture is required', 'NotAllowedError')
    if (id === 'o' && !w.airpods) throw new DOMException('', 'NotFoundError')
    if (schaltet) w.verstoesse.push('zwei Wechsel zugleich')
    schaltet = true
    if (stumm) { stumm.gain.value = 0; setTimeout(() => { stumm.gain.value = 1 }, 450) }
    await wait(id === 'l' ? 350 : 800)
    schaltet = false
    if (w.folgt) return nachAusgang(id)
    if (id === 'l' && w.luege > 0) { w.luege--; return note('Safari meldet den Wechsel, schaltet aber nicht') }
    w.ausgang = id === 'l' || !w.airpods ? 'laut' : 'ohr'
    note(`Ausgang ${w.ausgang}`)
    springe(300)
  }
  // --- Wo kam welcher Ton heraus? Aus dem Lautsprecher hört ihn auch das Mikrofon. ---
  const start = AudioBufferSourceNode.prototype.start
  AudioBufferSourceNode.prototype.start = function (at = 0, ...rest) {
    if (this.context !== eigen && this.buffer) {
      const { buffer } = this, x = buffer.getChannelData(0), laut = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length)
      setTimeout(() => {
        w.gespielt.push({ t: now(), wo: w.ausgang, dauer: buffer.duration, laut })
        if (w.ausgang !== 'laut' || !eigen) return
        const n = eigen.createBufferSource(), g = eigen.createGain(); n.buffer = buffer; g.gain.value = .15; n.connect(g).connect(ziel); start.call(n)
      }, Math.max(0, at - this.context.currentTime) * 1000)
    }
    return start.call(this, at, ...rest)
  }
  const tonstart = OscillatorNode.prototype.start
  OscillatorNode.prototype.start = function (at = 0) {
    if (this.context !== eigen) setTimeout(() => {
      if (w.ausgang !== 'laut' || !eigen) return
      const n = eigen.createOscillator(), g = eigen.createGain(); n.frequency.value = this.frequency.value; g.gain.value = .02; n.connect(g).connect(ziel); tonstart.call(n); n.stop(eigen.currentTime + .3)
    }, Math.max(0, at - this.context.currentTime) * 1000)
    return tonstart.call(this, at)
  }
  // --- Was von außen geschieht ---
  w.raus = () => {
    note('AirPods heraus'); w.airpods = false; w.ausgang = 'laut'
    if (w.offen?.art === 'ma') { w.offen.zustand = 'ended'; w.offen.kopf.gain.value = w.offen.funk.gain.value = 0; w.offen.track.dispatchEvent(new Event('ended')) }
    change()
  }
  /** `springt`: Das iPhone nimmt sich mit dem Einsetzen auch gleich das Mikrofon der AirPods. */
  w.rein = springt => {
    note('AirPods hinein'); w.airpods = true; w.ausgang = 'ohr'; listeSeit = now()
    if (springt && w.offen) waehle(w.offen, 'ma')
    change(); setTimeout(change, w.spaet + 50)
  }
  w.weg = () => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }
  w.da = () => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')) }
  const laufen = new Set()
  /** Spielt eine Aufnahme vor dem Mikrofon ab. `pegel` in dB: 0 ist so laut wie die eigene Stimme direkt am iPhone. */
  w.sagt = async (base64, pegel) => {
    raum(); const x = new Float32Array(Uint8Array.from(atob(base64), c => c.charCodeAt(0)).buffer), b = eigen.createBuffer(1, x.length, 16000), n = eigen.createBufferSource(), g = eigen.createGain()
    b.copyToChannel(x, 0); n.buffer = b; g.gain.value = .35 * 10 ** (pegel / 20); n.connect(g).connect(pegel < 0 && w.folgt ? fern : ziel); laufen.add(n); start.call(n)
    await wait(b.duration * 1000); laufen.delete(n)
  }
  w.still = () => { for (const n of laufen) try { n.stop() } catch {} laufen.clear() }
})()
