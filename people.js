// Wer spricht? Vergleicht Stimmabdrücke. Kurze Sätze reichen dafür oft nicht, dann entscheidet die Sprache.
const alike = (a, b) => a && b ? a.reduce((sum, x, i) => sum + x * b[i], 0) : -1
// Gemessen am iPhone: eigene Stimme 0,43 bis 0,63, Stimmen anderer meist höchstens 0,27, im Prüfstand auch einmal 0,36.
// Dazwischen entscheidet deshalb die Sprache mit. Die Stimme allein genügt nur, wenn sie eindeutig ist.
const clear = 0.45, alone = 0.5, doubt = 0.36, near = 0.4, recent = 8000

export class People {
  constructor(me) { this.me = me }

  /** `own` ist die Ähnlichkeit zur Aufnahme beim Einrichten. Was im Gespräch dazugelernt wurde, zählt etwas weniger:
   *  Es kann auch einmal von der falschen Person stammen. */
  compare(print) { const own = alike(this.me, print); return { own, me: Math.max(own, alike(this.near?.print, print) - 0.08), partner: alike(this.other?.print, print) } }

  /** Nur bei eindeutiger Stimme, sonst undefined. */
  sure({ me, partner }, foreign) {
    // Über die AirPods klingt die eigene Stimme wie am Telefon: am iPhone 0,41 bis 0,49 statt 0,43 bis 0,63.
    if (foreign && me >= near && me >= partner + 0.1) return 'ich'
    // Solange ich das Gegenüber noch nicht kenne, fehlt der Vergleich.
    if (me >= (this.other ? clear : alone) && me >= partner + 0.1) return 'ich'
    if (partner >= clear && partner >= me + 0.1) return 'partner'
    // Kurz nach dem Gegenüber genügt eine schwächere Ähnlichkeit, wenn die Stimme gar nicht nach mir klingt.
    if (partner >= 0.3 && me < 0.2) return 'partner'
  }

  /** Mit bekannter Sprache: Ich spreche `mine`, das Gegenüber die andere. */
  byLanguage({ me, partner }, own, seconds, loudness, lead = 1, now = performance.now()) {
    // Ein kurzes „Mhm“ oder „Hello“ hat kaum eine Sprache. Dann zählt, ob die Stimme wenigstens etwas nach mir klingt.
    if (own && lead < 0.2 && me < 0.25) own = false
    // Umgekehrt versteht die Erkennung Deutsch manchmal gleich auf Englisch. Klingt es nach mir, muss die Sprache klar sein.
    if (!own && me >= doubt && me > partner && lead < 0.15) own = true
    if (own) return me >= 0.12 || seconds < 1.2 ? 'ich' : 'fremd'
    // Nebengespräch: Das Gegenüber sprach gerade noch, und diese Stimme ist anders und deutlich leiser.
    const { other } = this
    if (other?.seconds > 3 && now - other.last < recent && partner < 0.15 && seconds > 1.5 && loudness < other.loudness * 0.4) return 'fremd'
    return 'partner'
  }

  /** Merkt sich, wie die Stimmen in diesem Gespräch klingen. Ganz kurze Sätze taugen dafür nicht. */
  learn(who, print, alike, seconds, loudness, now = performance.now()) {
    if (who === 'partner' && this.other) this.other.last = now
    if (seconds < 1.2 || who === 'fremd' || (who === 'ich' && alike.own < 0.4)) return
    // Klingt das angebliche Gegenüber nach mir, würde es sonst von da an jeden meiner Sätze an sich ziehen.
    if (who === 'partner' && alike.me >= clear) return
    const name = who === 'ich' ? 'near' : 'other', old = this[name]
    // Eine ganz andere Stimme in der Sprache des Gegenübers ist ein neues Gegenüber.
    const same = old && (who === 'ich' || alike.partner >= 0.25), weight = same ? Math.min(old.seconds, 12) : 0
    const mixed = print.map((x, i) => x * seconds + (same ? old.print[i] * weight : 0)), norm = Math.hypot(...mixed)
    this[name] = { print: mixed.map(x => x / norm), seconds: weight + seconds, last: now, loudness: same ? old.loudness * 0.7 + loudness * 0.3 : loudness }
  }
}
