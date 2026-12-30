'use strict'
// EL CALCULO DE LO QUE SE LE PAGA A UN EMPLEADO EN UN PERIODO
//
// Uno solo para la caja y para el celular: los dos arman la cuenta con los
// mismos datos (los dias trabajados, los movimientos de sueldo y las cajas de
// cada uno) y dan el mismo numero. El periodo es libre: una quincena, un mes,
// del 3 al 17, lo que va desde el ultimo pago.
//
//   horas trabajadas x valor hora (de cada dia)
//   + extras, aguinaldo, vacaciones, feriados
//   - adelantos, vales, fiado, roturas y descuentos
//   - faltantes de las cajas que abrio (salvo los perdonados)
//   = le corresponde
//   - lo que ya se le pago para ese periodo = saldo
//
// Las platas en centavos. Los dias son 'AAAA-MM-DD'.
;(function (raiz) {
  const imputada = (m) => m.periodoHasta || m.fecha
  const enRango = (d, desde, hasta) => d >= desde && d <= hasta
  const diaSemana = (dia) => new Date(dia + 'T12:00:00').getDay()

  // dias: filas de un empleado (o de todos, se filtra por usuarioId).
  function liquidar ({ dias = [], movimientos = [], cajas = [], usuarioId, desde, hasta }) {
    const misDias = dias.filter((f) => f.u === usuarioId && enRango(f.dia, desde, hasta))
    const trabajados = new Set()
    let minutos = 0; let minutosSemana = 0; let minutosFinde = 0; let sueldoHoras = 0
    let faltas = 0; let tardes = 0; let marcados = 0; let sinSalida = 0; let aMano = 0; let corregidos = 0
    let minutosPago = 0; let aRevisar = 0
    const completos = new Set()
    for (const f of misDias) {
      if (f.tipo === 'falta') { faltas++; continue }
      if (f.tipo === 'marcado') { marcados++; continue }
      trabajados.add(f.dia)
      minutos += f.minutos || 0
      sueldoHoras += f.monto || 0
      // Lo que se paga puede no ser lo fichado: el turno completo (ver pagar).
      const pagos = f.pago == null ? f.minutos || 0 : f.pago
      minutosPago += pagos
      if (f.completo) completos.add(f.dia + '|' + (f.programado || {}).desde)
      if (f.revisarPago) aRevisar++
      const d = diaSemana(f.dia)
      if (d >= 1 && d <= 4) minutosSemana += pagos
      else minutosFinde += pagos
      if (f.llegada && (f.llegada.estado === 'tarde' || f.llegada.estado === 'muy_tarde')) tardes++
      if (f.cerradoSolo || (f.salidaEstado && f.salidaEstado.estado === 'sin_salida')) sinSalida++
      if (f.manual) aMano++
      if ((f.correcciones || []).length) corregidos++
    }
    const movs = movimientos.filter((m) => m.usuarioId === usuarioId && !m.anulado && enRango(imputada(m), desde, hasta))
      .sort((a, b) => imputada(a).localeCompare(imputada(b)) || String(a.fecha).localeCompare(String(b.fecha)))
    const suma = (tipos) => movs.filter((m) => tipos.includes(m.tipo)).reduce((s, m) => s + (m.importe || 0), 0)
    const faltantes = cajas.filter((c) => c.u === usuarioId && enRango(c.dia, desde, hasta) && c.cerrada && typeof c.diferencia === 'number' && c.diferencia < 0)
      .map((c) => ({ cajaId: c.id, dia: c.dia, importe: -c.diferencia, perdonado: !!c.perdonado, sinDescuento: !!c.sinDescuento, cerradaPor: c.cerroNombre || '', relevo: !!c.relevo }))
    const faltante = faltantes.filter((f) => !f.perdonado).reduce((s, f) => s + f.importe, 0)
    const extras = suma(['bono'])
    const adicionales = suma(['feriado', 'vacaciones', 'aguinaldo'])
    const adelantos = suma(['adelanto', 'vale'])
    const fiado = suma(['fiado'])
    const descuentos = suma(['rotura', 'descuento'])
    const aCobrar = sueldoHoras + extras + adicionales - adelantos - fiado - descuentos - faltante
    const pagado = suma(['pago'])
    return {
      usuarioId, desde, hasta,
      dias: trabajados.size, minutos, minutosPago, turnosCompletos: completos.size, aRevisar, minutosSemana, minutosFinde, sueldoHoras,
      faltas, tardes, marcados, sinSalida, aMano, corregidos,
      extras, adicionales, adelantos, fiado, descuentos, faltante,
      aCobrar, pagado, saldo: aCobrar - pagado,
      movimientos: movs, faltantes
    }
  }

  // --- periodos ----------------------------------------------------------------
  const p2 = (n) => String(n).padStart(2, '0')
  const iso = (f) => f.getFullYear() + '-' + p2(f.getMonth() + 1) + '-' + p2(f.getDate())
  const fecha = (dia) => new Date(dia + 'T12:00:00')
  function sumarDias (dia, n) { const f = fecha(dia); f.setDate(f.getDate() + n); return iso(f) }
  const finDeMes = (dia) => { const f = fecha(dia); return iso(new Date(f.getFullYear(), f.getMonth() + 1, 0)) }
  const mesAntes = (dia) => { const f = fecha(dia); return iso(new Date(f.getFullYear(), f.getMonth() - 1, 1)) }

  // Los periodos de siempre, para elegir con un toque.
  function periodos (hoy, ultimoPagoHasta) {
    const m1 = hoy.slice(0, 8) + '01'
    const q2 = hoy.slice(0, 8) + '16'
    const enSegunda = hoy >= q2
    const ant = mesAntes(hoy)
    const lunes = sumarDias(hoy, -((diaSemana(hoy) + 6) % 7))
    const out = [
      { id: 'quincena', texto: 'Esta quincena', desde: enSegunda ? q2 : m1, hasta: enSegunda ? finDeMes(hoy) : hoy.slice(0, 8) + '15' },
      { id: 'quincena_pasada', texto: 'Quincena pasada', desde: enSegunda ? m1 : ant.slice(0, 8) + '16', hasta: enSegunda ? hoy.slice(0, 8) + '15' : finDeMes(ant) },
      { id: 'mes', texto: 'Este mes', desde: m1, hasta: finDeMes(hoy) },
      { id: 'mes_pasado', texto: 'Mes pasado', desde: ant, hasta: finDeMes(ant) },
      { id: 'semana', texto: 'Esta semana', desde: lunes, hasta: sumarDias(lunes, 6) },
      { id: 'semana_pasada', texto: 'Semana pasada', desde: sumarDias(lunes, -7), hasta: sumarDias(lunes, -1) }
    ]
    if (ultimoPagoHasta && ultimoPagoHasta < hoy) out.unshift({ id: 'desde_pago', texto: 'Desde el último pago', desde: sumarDias(ultimoPagoHasta, 1), hasta: hoy })
    return out
  }

  // Los meses ('AAAA-MM') que toca un periodo.
  function mesesDe (desde, hasta) {
    const out = []
    let d = desde.slice(0, 8) + '01'
    while (d <= hasta) { out.push(d.slice(0, 7)); d = iso(new Date(fecha(d).getFullYear(), fecha(d).getMonth() + 1, 1)) }
    return out
  }

  // Todos los dias de un periodo, del mas nuevo al mas viejo.
  function diasDe (desde, hasta) {
    const out = []
    for (let d = hasta; d >= desde && out.length < 400; d = sumarDias(d, -1)) out.push(d)
    return out
  }

  const textoHoras = (min) => Math.floor((min || 0) / 60) + ' h ' + p2((min || 0) % 60)

  // --- lo que se le dijo contra lo que trabajo ---------------------------------

  const NOMBRE_DIA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
  const lunesDe = (dia) => sumarDias(dia, -((diaSemana(dia) + 6) % 7))
  const semanaDe = (lunes) => [0, 1, 2, 3, 4, 5, 6].map((n) => sumarDias(lunes, n))
  const aMin = (h) => { const [a, b] = String(h).split(':').map(Number); return a * 60 + b }

  // Un dia puede tener mas de un turno: el primero va en desde/hasta y los
  // demas en otros (asi lo que solo mira desde/hasta sigue andando).
  const tramosDe = (t) => (t && t.desde && t.hasta ? [{ desde: t.desde, hasta: t.hasta }].concat(t.otros || []) : [])
  const duraTramo = (t) => { const m = aMin(t.hasta) - aMin(t.desde); return m <= 0 ? m + 24 * 60 : m }

  // Cuanto dura lo que se le dijo ese dia (23:00 a 07:00 son 8 horas).
  const minutosTurno = (t) => tramosDe(t).reduce((s, x) => s + duraTramo(x), 0)

  // Varios tramos de un mismo dia, ordenados: los pegados (13-21 y 21-3) son un
  // solo turno. Si dos se pisan, no se puede.
  function juntarTramos (lista) {
    const x = lista.map((t) => ({ ini: aMin(t.desde), fin: aMin(t.desde) + duraTramo(t) })).sort((a, b) => a.ini - b.ini)
    const out = []
    for (const t of x) {
      const u = out[out.length - 1]
      if (u && t.ini < u.fin) return { ok: false, error: 'los turnos se pisan' }
      if (u && t.ini === u.fin && t.fin - u.ini < 24 * 60) u.fin = t.fin
      else out.push(t)
    }
    if (!out.length) return { ok: true, turno: null }
    const [uno, ...otros] = out.map((t) => ({ desde: enHora(t.ini), hasta: enHora(t.fin) }))
    return { ok: true, turno: otros.length ? Object.assign(uno, { otros }) : uno }
  }
  const enHora = (min) => { const m = ((min % 1440) + 1440) % 1440; return p2(Math.floor(m / 60)) + ':' + p2(m % 60) }

  // Lo que se escribe rapido en la planilla: "8-16", "8 a 16", "22:30-6",
  // "8.30 a 14". Dos turnos el mismo dia: "1-4 y 21-4". Vacio, "-" o "franco"
  // es que no trabaja.
  function leerTurno (texto) {
    const t = String(texto == null ? '' : texto).trim().toLowerCase()
    if (!t || /^(-|–|—|x|no|libre|franco|f)$/.test(t)) return { ok: true, turno: null }
    const partes = t.split(/\s+y\s+|\s*[,+]\s*/).filter(Boolean)
    if (partes.length > 1) {
      if (partes.length > 3) return { ok: false, error: '"' + texto + '": son demasiados turnos para un día' }
      const tramos = []
      for (const p of partes) {
        const x = leerTurno(p)
        if (!x.ok) return x
        if (x.turno) tramos.push(x.turno)
      }
      const j = juntarTramos(tramos)
      return j.ok ? j : { ok: false, error: '"' + texto + '": ' + j.error }
    }
    const m = t.match(/^(?:de\s+)?(\d{1,2})(?:[:.](\d{2}))?\s*(?:hs?)?\s*(?:-|–|—|a|\/|\s)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(?:hs?)?$/)
    if (!m) return { ok: false, error: 'No se entiende "' + texto + '": escribilo como 8-16 o 22:30-6' }
    const hora = (h, min) => {
      const a = Number(h) === 24 ? 0 : Number(h)
      const b = Number(min || 0)
      return a > 23 || b > 59 ? null : p2(a) + ':' + p2(b)
    }
    const desde = hora(m[1], m[2])
    const hasta = hora(m[3], m[4])
    if (!desde || !hasta) return { ok: false, error: '"' + texto + '": esa hora no existe' }
    if (desde === hasta) return { ok: false, error: '"' + texto + '": la entrada y la salida no pueden ser la misma hora' }
    return { ok: true, turno: { desde, hasta } }
  }

  const horaCorta = (h) => String(h).replace(/^0/, '').replace(':00', '')
  const textoTurno = (t) => tramosDe(t).map((x) => horaCorta(x.desde) + '-' + (x.hasta === '00:00' ? '24' : horaCorta(x.hasta))).join(' y ')
  const textoLargo = (t) => tramosDe(t).map((x) => x.desde + ' a ' + x.hasta).join(' y ')

  // dias: las filas de la planilla (de la caja o las que suben al celular).
  // Un dia con el turno abierto todavia no se compara: se cuenta al terminar.
  // Franco, vacaciones, enfermo o justificada: ese dia no se le pedian horas.
  function comparar ({ dias = [], usuarioId, desde, hasta }) {
    const por = {}
    for (const f of dias) {
      if ((f.u || f.usuarioId) !== usuarioId || !enRango(f.dia, desde, hasta)) continue
      const g = por[f.dia] || (por[f.dia] = { dia: f.dia, dichas: 0, trabajadas: 0 })
      // Cada turno del dia cuenta una sola vez, aunque lo haya fichado en dos partes.
      const clave = textoTurno(f.programado)
      const vistos = g.vistos || (g.vistos = new Set())
      const min = vistos.has(clave) ? 0 : minutosTurno(f.programado)
      vistos.add(clave)
      if (f.tipo === 'marcado') { g.marca = f.marca; g.justificadas = (g.justificadas || 0) + min; continue }
      g.dichas += min
      if (f.tipo === 'falta') { g.falta = true; continue }
      g.trabajadas += f.minutos || 0
      if (f.abierto) g.enCurso = true
      if (f.cerradoSolo || (f.salidaEstado && f.salidaEstado.estado === 'sin_salida')) g.revisar = true
    }
    const r = { usuarioId, desde, hasta, dichas: 0, trabajadas: 0, diferencia: 0, deMas: 0, deMenos: 0, fueraDeHorario: 0, justificadas: 0, enCurso: 0, aRevisar: 0, porDia: por }
    for (const g of Object.values(por)) {
      delete g.vistos
      g.diferencia = g.trabajadas - g.dichas
      if (g.enCurso) { r.enCurso++; continue }
      if (g.revisar) r.aRevisar++
      r.dichas += g.dichas
      r.trabajadas += g.trabajadas
      r.justificadas += g.justificadas || 0
      if (g.diferencia > 0) r.deMas += g.diferencia
      else r.deMenos -= g.diferencia
      if (!g.dichas) r.fueraDeHorario += g.trabajadas
    }
    r.diferencia = r.trabajadas - r.dichas
    return r
  }

  // "+1 h 20", "-45 min", "igual".
  function textoDiferencia (min) {
    const m = Math.abs(Math.round(min || 0))
    if (!m) return 'igual'
    return (min > 0 ? '+' : '-') + (m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + p2(m % 60) : ''))
  }

  // La semana en texto, para mandarla por WhatsApp.
  // lista: [{ nombre, dias: [{ dia, turno }] }]
  function textoSemana (lista, titulo) {
    const dm = (dia) => Number(dia.slice(8, 10)) + '/' + Number(dia.slice(5, 7))
    const bloques = lista.filter((u) => u.dias.some((d) => d.turno)).map((u) => {
      const min = u.dias.reduce((s, d) => s + minutosTurno(d.turno), 0)
      return ['*' + u.nombre + '* (' + textoHoras(min).replace(' h 00', ' h') + ')']
        .concat(u.dias.map((d) => NOMBRE_DIA[diaSemana(d.dia)] + ' ' + dm(d.dia) + ': ' + (textoLargo(d.turno) || 'franco')))
        .join('\n')
    })
    return [titulo].concat(bloques).filter(Boolean).join('\n\n')
  }

  // --- cuanto se paga de cada turno ----------------------------------------------
  //
  // Con reglas.turnoCompleto, si entre lo fichado y el turno que tenia hay pocos
  // minutos (reglas.margenTurno) se paga el turno entero. Si hay mas, se paga lo
  // fichado y queda para revisar, hasta que el dueño lo corrija o lo de por bueno.
  // Un turno fichado en dos partes (cerro la caja en el medio) se mira junto.
  // Devuelve id del fichaje -> { pago, completo, revisar }.
  function pagar (filas, reglas) {
    const out = new Map()
    const grupos = new Map()
    for (const f of filas) {
      if (f.tipo !== 'fichaje') continue
      out.set(f.id, { pago: f.minutos || 0, completo: false, revisar: false })
      if (!reglas || !reglas.turnoCompleto || !f.programado) continue
      const k = (f.u || f.usuarioId) + '|' + f.dia + '|' + f.programado.desde
      if (!grupos.has(k)) grupos.set(k, [])
      grupos.get(k).push(f)
    }
    for (const g of grupos.values()) {
      if (g.some((f) => f.abierto)) continue
      const plan = minutosTurno(g[0].programado)
      const dif = g.reduce((s, f) => s + (f.minutos || 0), 0) - plan
      const ultimo = g.slice().sort((a, b) => String(a.entrada).localeCompare(String(b.entrada)))[g.length - 1]
      const x = out.get(ultimo.id)
      if (Math.abs(dif) <= (reglas.margenTurno || 0) && x.pago - dif >= 0) {
        x.pago -= dif
        for (const f of g) out.get(f.id).completo = true
      } else if (!g.some((f) => (f.correcciones || []).length || f.manual)) x.revisar = true
    }
    return out
  }

  // --- cambios de turno ------------------------------------------------------------
  //
  // Le tocaba a una y fue otra: el pedazo de un turno que la que lo tenia no
  // hizo, contra lo que otra trabajo fuera de SU horario. Los minutos sueltos
  // del relevo no cuentan (minimo). No cambia nada: es para avisar y que el
  // dueño lo confirme (aplicarCambio arma como queda la planilla).
  const minutoDe = (dia, min) => Date.UTC(Number(dia.slice(0, 4)), Number(dia.slice(5, 7)) - 1, Number(dia.slice(8, 10))) / 60000 + min
  const localDe = (iso2) => { const f = new Date(iso2); return iso(f) + 'T' + p2(f.getHours()) + ':' + p2(f.getMinutes()) }
  const restar = (tramos, quitar) => quitar.reduce((l, q) => l.flatMap((t) => {
    if (q[1] <= t[0] || q[0] >= t[1]) return [t]
    return [[t[0], q[0]], [q[1], t[1]]].filter((x) => x[1] > x[0])
  }), tramos)

  // aLocal: ISO -> 'AAAA-MM-DDTHH:MM' del local (el conector corre en otra zona).
  function cambiosDeTurno ({ dias = [], desde, hasta, ahora, aLocal = localDe, minimo = 60 }) {
    const abs = (iso2) => { const t = aLocal(iso2); return minutoDe(t.slice(0, 10), aMin(t.slice(11, 16))) }
    const tope = abs(ahora || new Date().toISOString())
    const turnos = new Map()
    const fichados = []
    for (const f of dias) {
      const u = f.u || f.usuarioId
      if (f.programado && f.programado.desde) {
        const ini = minutoDe(f.dia, aMin(f.programado.desde))
        const k = u + '|' + ini
        if (!turnos.has(k)) turnos.set(k, { u, dia: f.dia, desde: f.programado.desde, hasta: f.programado.hasta, ini, fin: ini + duraTramo(f.programado), marcado: f.tipo === 'marcado', falto: f.tipo !== 'fichaje' })
      }
      if (f.tipo === 'fichaje') fichados.push({ u, id: f.id, abierto: !!f.abierto, t: [abs(f.entrada), f.salida ? abs(f.salida) : Math.max(tope, abs(f.entrada))] })
    }
    const lista = [...turnos.values()]
    const deU = (l, u) => l.filter((x) => x.u === u)
    const extras = fichados.filter((f) => !f.abierto).map((f) => ({ u: f.u, id: f.id, tramos: restar([f.t], deU(lista, f.u).map((t) => [t.ini, t.fin])) }))
    const redondo = (min) => Math.round(min / 15) * 15
    const out = []
    for (const t of lista) {
      if (t.marcado || t.fin > tope || !enRango(t.dia, desde, hasta)) continue
      const solo = restar([[t.ini, t.fin]], deU(fichados, t.u).map((f) => f.t))
      const por = new Map()
      for (const x of extras) {
        if (x.u === t.u) continue
        for (const a of solo) for (const b of x.tramos) {
          const c = [Math.max(a[0], b[0]), Math.min(a[1], b[1])]
          if (c[1] <= c[0]) continue
          const g = por.get(x.u) || por.set(x.u, { ini: c[0], fin: c[1], minutos: 0, ids: new Set() }).get(x.u)
          g.ini = Math.min(g.ini, c[0]); g.fin = Math.max(g.fin, c[1]); g.minutos += c[1] - c[0]; g.ids.add(x.id)
        }
      }
      for (const [fue, g] of por) {
        if (g.minutos < minimo) continue
        const ini = g.ini - t.ini <= 30 ? t.ini : redondo(g.ini)
        const fin = t.fin - g.fin <= 30 ? t.fin : redondo(g.fin)
        const base = minutoDe(t.dia, 0)
        out.push({ dia: t.dia, turno: { desde: t.desde, hasta: t.hasta }, tenia: t.u, fue, desde: enHora(ini - base), hasta: enHora(fin - base), entero: ini === t.ini && fin === t.fin, falto: t.falto, minutos: g.minutos, fichajes: [...g.ids] })
      }
    }
    // Se cambiaron entre ellas: cada una hizo un turno de la otra.
    for (const a of out) if (out.some((b) => b !== a && b.tenia === a.fue && b.fue === a.tenia)) a.entreEllas = true
    return out.sort((a, b) => a.dia.localeCompare(b.dia) || a.turno.desde.localeCompare(b.turno.desde))
  }

  // Como quedan los turnos de las dos despues de un cambio (o de varios).
  // turnoDe(usuarioId, dia) es lo que tiene hoy la planilla. Devuelve la lista
  // para guardar: [{ usuarioId, dia, desde, hasta, otros? } o { ..., libre }].
  function aplicarCambios (cambios, turnoDe) {
    const planes = new Map()
    const plan = (u, dia) => {
      const k = u + '|' + dia
      if (!planes.has(k)) {
        const tramos = tramosDe(turnoDe(u, dia)).map((t) => [aMin(t.desde), aMin(t.desde) + duraTramo(t)])
        planes.set(k, { u, dia, tramos, original: tramos })
      }
      return planes.get(k)
    }
    // Primero se sacan todos y despues se ponen (si se cambiaron entre ellas, no se pisan).
    const poner = []
    for (const c of cambios) {
      const a = plan(c.tenia, c.dia)
      // Contra el turno como estaba: dos pueden cubrir cada una una parte.
      const t = a.original.find((x) => x[0] === aMin(c.turno.desde))
      if (!t) return { ok: false, error: 'ese día ya no tiene el turno de ' + c.turno.desde + ' a ' + c.turno.hasta }
      let ini = aMin(c.desde || c.turno.desde)
      if (ini < t[0]) ini += 1440
      const fin = ini + duraTramo({ desde: c.desde || c.turno.desde, hasta: c.hasta || c.turno.hasta })
      if (ini < t[0] || fin > t[1]) return { ok: false, error: 'el horario del cambio no entra en el turno de ' + c.turno.desde + ' a ' + c.turno.hasta }
      if (!a.tramos.some((x) => x[0] <= ini && x[1] >= fin)) return { ok: false, error: 'dos personas figuran cubriendo la misma parte del turno de ' + c.turno.desde + ' a ' + c.turno.hasta }
      a.tramos = restar(a.tramos, [[ini, fin]])
      poner.push(ini >= 1440 ? { u: c.fue, dia: sumarDias(c.dia, 1), t: [ini - 1440, fin - 1440] } : { u: c.fue, dia: c.dia, t: [ini, fin] })
    }
    for (const x of poner) plan(x.u, x.dia).tramos.push(x.t)
    // Lo que quedo despues de la medianoche es del dia siguiente.
    for (const x of [...planes.values()]) {
      for (const t of x.tramos.filter((y) => y[0] >= 1440)) plan(x.u, sumarDias(x.dia, 1)).tramos.push([t[0] - 1440, t[1] - 1440])
      x.tramos = x.tramos.filter((y) => y[0] < 1440)
    }
    const lista = []
    for (const x of planes.values()) {
      const j = juntarTramos(x.tramos.map((t) => ({ desde: enHora(t[0]), hasta: enHora(t[1]) })))
      if (!j.ok) return { ok: false, error: 'a la que lo cubre se le pisa con otro turno que ya tiene ese día', usuarioId: x.u, dia: x.dia }
      lista.push(Object.assign({ usuarioId: x.u, dia: x.dia }, j.turno || { libre: true }))
    }
    return { ok: true, cambios: lista }
  }

  // --- el corte -----------------------------------------------------------------------

  const CORTES = { quincena: 'Quincena', semana: 'Semana', mes: 'Mes' }

  // El corte de una persona: el que ya cerro (es el que hay que pagar) y el que
  // corre. reglas: { corte, cortes: { usuarioId: tipo }, diasParaPagar }.
  function corteDe (reglas, hoy, usuarioId) {
    const r = reglas || {}
    const propio = (r.cortes || {})[usuarioId]
    const tipo = CORTES[propio] ? propio : CORTES[r.corte] ? r.corte : 'mes'
    const p = periodos(hoy)
    const de = (id) => { const x = p.find((y) => y.id === id); return { desde: x.desde, hasta: x.hasta, pagarHasta: sumarDias(x.hasta, r.diasParaPagar || 0) } }
    return { tipo, cerrado: de(tipo + (tipo === 'mes' ? '_pasado' : '_pasada')), actual: de(tipo) }
  }
  const diasEntre = (a, b) => Math.round((minutoDe(b, 0) - minutoDe(a, 0)) / 1440)

  // Cuanto hay que pagarle a cada uno: por el corte que cerro (con los dias que
  // quedan) y lo que va del que corre.
  function pagosDelCorte ({ empleados = [], dias = [], movimientos = [], cajas = [], reglas, hoy }) {
    const lista = empleados.map((u) => {
      const c = corteDe(reglas, hoy, u.usuarioId)
      const cuenta = (p) => Object.assign(liquidar({ dias, movimientos, cajas, usuarioId: u.usuarioId, desde: p.desde, hasta: p.hasta }), { pagarHasta: p.pagarHasta })
      const cerrado = cuenta(c.cerrado)
      const actual = cuenta(c.actual)
      const quedan = diasEntre(hoy, c.cerrado.pagarHasta)
      const sinValor = !u.valorHoraLunJue && !u.valorHoraVieDom && cerrado.minutos + actual.minutos > 0
      const estado = sinValor ? 'sin_valor' : cerrado.saldo > 0 ? (quedan < 0 ? 'atrasado' : 'a_pagar') : cerrado.pagado > 0 ? 'pagado' : 'nada'
      return { usuarioId: u.usuarioId, nombre: u.nombre, corte: c.tipo, cerrado, actual, diasQuedan: quedan, estado }
    }).filter((x) => x.estado !== 'nada' || x.actual.minutos || x.actual.saldo || x.cerrado.saldo)
    return { hoy, lista, total: { aPagar: lista.reduce((s, x) => s + Math.max(0, x.cerrado.saldo), 0), enCurso: lista.reduce((s, x) => s + Math.max(0, x.actual.saldo), 0) } }
  }
  function textoPlazo (x) {
    if (x.estado === 'sin_valor') return 'No tiene valor hora cargado'
    if (x.estado === 'pagado') return 'Pagado'
    if (x.estado === 'nada') return 'Nada para pagar'
    const n = x.diasQuedan
    return n < 0 ? 'Atrasado ' + (-n) + (n === -1 ? ' día' : ' días') : n === 0 ? 'Se paga hoy' : n === 1 ? 'Queda 1 día' : 'Quedan ' + n + ' días'
  }

  const PersonalCalculo = {
    liquidar, periodos, mesesDe, diasDe, sumarDias, imputada, textoHoras,
    NOMBRE_DIA, diaSemana, lunesDe, semanaDe, minutosTurno, tramosDe, juntarTramos, leerTurno, textoTurno, textoLargo, comparar,
    pagar, cambiosDeTurno, aplicarCambios, CORTES, corteDe, pagosDelCorte, textoPlazo, textoDiferencia, textoSemana
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = PersonalCalculo
  else raiz.PersonalCalculo = PersonalCalculo
})(typeof window !== 'undefined' ? window : this)
