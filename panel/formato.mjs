// Lo que comparten el conector y la app del celular. La pantalla Movimientos usa
// estas mismas reglas (salidas.mjs y efectivo.mjs): se publican con el panel.
// Por eso esos dos archivos solo pueden importar de aca.

export const aPesos = (c) => Math.round(Number(c) || 0) / 100

export function sinAcentos (t) {
  return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

// La hora del local (Argentina no cambia la hora: siempre UTC-3).
export function horaLocal (iso) {
  const t = new Date(iso).getTime()
  return Number.isFinite(t) ? new Date(t - 3 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : iso
}
