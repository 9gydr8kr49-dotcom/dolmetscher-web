// Aufträge an einen Hintergrund, der rechnet. Töne kommen stückweise, noch bevor der Auftrag fertig ist.
let number = 0
export function background(file, limit, threads = 2) {
  const worker = new Worker(`${file}?18&mb=${limit}&kerne=${threads}`, { type: 'module' }), waiting = {}
  worker.onmessage = ({ data }) => {
    if (data.progress) return call.progress?.(data)
    if (data.sound) return call.sounds.get(data.id)?.(data)
    const { done, fail } = waiting[data.id]
    delete waiting[data.id]
    data.error ? fail(new Error(data.error)) : done({ ...data.result, time: data.time })
  }
  worker.onerror = event => { for (const id in waiting) waiting[id].fail(new Error(event.message || `${file} gestoppt`)) }
  const call = (name, ...args) => new Promise((done, fail) => { waiting[++number] = { done, fail }; worker.postMessage({ id: number, name, args }) })
  call.sounds = new Map()
  call.end = () => worker.terminate()
  return call
}
