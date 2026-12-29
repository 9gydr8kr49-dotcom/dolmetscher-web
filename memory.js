// onnxruntime reserviert für jeden Hintergrund 4 GB Adressraum. Beim dritten sagt das iPhone „Out of memory“, obwohl nur
// ein Bruchteil gebraucht wird. Deshalb bekommt jeder Hintergrund eine passende Obergrenze: ?mb=… in seiner Adresse.
const limit = Number(new URL(self.location.href).searchParams.get('mb')) * 16
const Memory = WebAssembly.Memory
export const memories = []
WebAssembly.Memory = function (options) {
  const made = new Memory(options.shared && limit ? { ...options, maximum: Math.min(options.maximum, limit) } : options)
  memories.push(made)
  return made
}
WebAssembly.Memory.prototype = Memory.prototype
