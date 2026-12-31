// EL EFECTIVO YA RETIRADO (solo el dueño que ve las cuentas de Mercado Pago)
//
//   efectivo_ver      cuanto tiene que quedar en cada sucursal y en que se fue
//   efectivo_anotar   el conteo, un deposito, algo personal u otra salida
//
// Entra lo entregado en cada cierre y salen los pagos, gastos y sueldos cargados
// como efectivo de afuera del cajon: eso lo junta solo pos_efectivo_juntar
// (docs/panel-supabase-efectivo.sql). El saldo arranca en el ultimo conteo.

import { aPesos, horaLocal, sinAcentos } from './formato.mjs'

const pesos = (c) => (c < 0 ? '-$' : '$') + (Math.abs(Math.round(Number(c) || 0)) / 100).toLocaleString('es-AR', { maximumFractionDigits: 2 })
const esFecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '') && !isNaN(Date.parse(f + 'T00:00:00Z'))
const diaLocal = (iso) => new Date(Date.parse(iso) - 3 * 3600000).toISOString().slice(0, 10)
const correrDia = (f, n) => new Date(Date.parse(f + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const q = encodeURIComponent
const NOMBRE = { cierre: 'entregado en los cierres', pago: 'pagos a proveedores', gasto: 'gastos y sueldos', personal: 'personal', deposito: 'depósitos', otra_salida: 'otras salidas', ingreso: 'otros ingresos', conteo: 'conteo' }
const FALTA_NUBE = 'Todavía no está preparada la cuenta del efectivo (docs/panel-supabase-efectivo.sql).'

// Lo que paso despues del ultimo conteo. Lo de antes ya esta adentro de lo contado.
// De los pagos y gastos se sabe el dia, no la hora: si son del mismo dia del
// conteo cuentan solo los que se cargaron despues.
export function saldoEfectivo (filas) {
  const valen = filas.filter((f) => !f.anulado && !f.descartado)
  const conteo = valen.filter((f) => f.que === 'conteo').sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts))[0] || null
  const t = conteo ? Date.parse(conteo.ts) : -Infinity
  const dia = conteo ? diaLocal(conteo.ts) : ''
  const despues = valen.filter((f) => f.que !== 'conteo' && (f.que === 'cierre' ? Date.parse(f.ts) > t : f.fecha > dia || (f.fecha === dia && Date.parse(f.creado) > t)))
  return { conteo, despues, queda: conteo ? despues.reduce((s, f) => s + Number(f.importe), Number(conteo.importe)) : null }
}

// Los cierres que pueden torcer la cuenta. No acusa: pregunta.
export function cierresParaMirar (filas) {
  const cierres = filas.filter((f) => f.que === 'cierre' && !f.anulado).sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))
  const salida = []
  cierres.forEach((c, i) => {
    if (c.descartado) return
    const d = c.datos || {}
    const dif = Number(d.diferencia) || 0
    const previo = cierres.slice(0, i).reverse().find((x) => (x.datos || {}).terminal === d.terminal)
    const base = { id: c.id, cierre: c.detalle + ', ' + horaLocal(c.ts), entregado: aPesos(c.importe) }
    if (d.sin_dato) salida.push({ ...base, que_pasa: 'No quedó anotado cuánto se dejó de fondo: no se sabe cuánto se entregó y no está sumado.' })
    else if (dif > 0 && previo && !previo.descartado && previo.importe > 0 && Math.abs(dif - previo.importe) <= previo.importe * 0.01) salida.push({ ...base, que_pasa: 'Sobraron ' + pesos(dif) + ', lo mismo que se entregó en el cierre anterior (' + previo.detalle + ', ' + horaLocal(previo.ts) + '): parece la misma plata contada dos veces.', que_hacer: 'Si es así, efectivo_anotar que=descartar con este id.' })
    else if (d.fuera && dif < 0 && -dif >= (Number(d.esperado) || 0) * 0.1) salida.push({ ...base, que_pasa: 'Faltaron ' + pesos(-dif) + '.', que_hacer: 'Si esa plata ya la había retirado el dueño, falta sumarla: efectivo_anotar que=ingreso.' })
    if (Number(d.ingresos) > 0) salida.push({ ...base, que_pasa: 'En ese turno se pusieron ' + pesos(d.ingresos) + ' en el cajón.', que_hacer: 'Si salieron del efectivo retirado (para cambio), falta restarlos: efectivo_anotar que=otra_salida.' })
  })
  return salida.reverse()
}

export function herramientasEfectivo ({ db, sucursales, texto, CONFIRMADO, REPETIR, PASOS }) {
  const h = {}

  async function rest (ruta, op) {
    try { return (await db.rest(ruta, op)) || [] } catch (e) {
      if (e.status === 404 || /pos_efectivo|pos_mp_/.test(e.message)) throw new Error(FALTA_NUBE)
      throw e
    }
  }

  // Las sucursales cuyo efectivo lleva este usuario.
  async function mias (nombre) {
    const cuentas = await rest('pos_mp_cuentas?select=sucursal_id,personales')
    const todas = (await sucursales()).flatMap((s) => { const c = cuentas.find((x) => x.sucursal_id === s.sucursal_id); return c ? [{ ...s, personales: c.personales }] : [] })
    if (!todas.length) throw new Error('Este usuario no lleva la cuenta del efectivo.')
    if (!nombre) return todas
    const l = todas.filter((s) => s.sucursal_id === nombre || sinAcentos(s.nombre).includes(sinAcentos(nombre)))
    if (l.length !== 1) throw new Error('No sé qué sucursal es "' + nombre + '". Son: ' + todas.map((s) => s.nombre).join(', '))
    return l
  }

  // Trae lo ultimo de las cajas; si no se puede, sigue con lo que ya habia.
  async function juntar () {
    try { await db.rest('rpc/pos_efectivo_juntar', { metodo: 'POST', cuerpo: {} }); return true } catch (_) { return false }
  }

  async function filasDe (suc, desde) {
    const [conteo] = await rest('pos_efectivo?select=*&que=eq.conteo&anulado=is.false&descartado=is.null&sucursal_id=eq.' + q(suc.sucursal_id) + '&order=ts.desc&limit=1')
    const inicio = [desde, conteo && correrDia(diaLocal(conteo.ts), -2)].filter(Boolean).sort()[0]
    const filas = []
    for (let i = 0; i < 20000; i += 1000) {
      const f = await rest('pos_efectivo?select=*&sucursal_id=eq.' + q(suc.sucursal_id) + '&fecha=gte.' + inicio + '&order=fecha.desc,id&limit=1000&offset=' + i)
      filas.push(...f)
      if (f.length < 1000) break
    }
    return filas
  }

  const ultimoMes = () => correrDia(diaLocal(new Date().toISOString()), -30)

  // Para pago_proveedor y gasto_cargar: cuanto quedaria. Nunca frena el pago.
  async function quedaria (suc, sale) {
    try {
      const [s] = await mias(suc.sucursal_id)
      await juntar()
      const { queda } = saldoEfectivo(await filasDe(s, ultimoMes()))
      return queda == null ? undefined : { habia: aPesos(queda), queda: aPesos(queda - sale), ojo: queda < sale ? 'Según la cuenta no alcanza: preguntale si salió de otro lado o si falta anotar algo.' : undefined }
    } catch (_) { return undefined }
  }

  h.efectivo_ver = {
    descripcion: 'La plata en efectivo que el dueño ya retiró de las cajas: cuánto tiene que quedarle de cada sucursal y en qué se fue. Suma sola lo entregado en cada cierre y resta sola los pagos, gastos y sueldos cargados con medio efectivo. El saldo arranca en el último conteo: si falta, pedile al usuario que cuente cuánto tiene de cada sucursal y anotalo con efectivo_anotar que=conteo. No es el efectivo del cajón (ese es caja_actual). Si trae para_mirar, contáselo en simple y preguntale; no acuses a nadie.',
    soloLeer: true,
    campos: {
      sucursal: { tipo: 'texto', opcional: true, desc: 'Una sucursal; sin esto, todas' },
      desde: { tipo: 'fecha', opcional: true, desc: 'AAAA-MM-DD, para ver los movimientos de un período (sin esto, desde el último conteo)' },
      hasta: { tipo: 'fecha', opcional: true, desc: 'AAAA-MM-DD' }
    },
    // a.limite: lo usa la pantalla Movimientos, que muestra todo.
    async correr (a) {
      const limite = a.limite || 80
      if ((a.desde && !esFecha(a.desde)) || (a.hasta && !esFecha(a.hasta)) || (a.desde && a.hasta && a.desde > a.hasta)) throw new Error('Las fechas no son válidas')
      const lista = await mias(a.sucursal)
      const alDia = await juntar()
      const salida = []
      let total = 0
      for (const s of lista) {
        const filas = await filasDe(s, a.desde || (a.hasta && a.hasta < ultimoMes() ? correrDia(a.hasta, -30) : ultimoMes()))
        const { conteo, despues, queda } = saldoEfectivo(filas)
        total = queda == null || total == null ? null : total + queda
        const periodo = a.desde || a.hasta
        const ver = (periodo ? filas.filter((f) => !f.anulado && !f.descartado && (!a.desde || f.fecha >= a.desde) && (!a.hasta || f.fecha <= a.hasta)) : despues)
          .filter((f) => f.que === 'conteo' || Number(f.importe) !== 0)
          .sort((x, y) => Date.parse(y.ts) - Date.parse(x.ts))
        const suma = {}
        for (const f of ver) if (f.que !== 'conteo') suma[NOMBRE[f.que]] = (suma[NOMBRE[f.que]] || 0) + Number(f.importe)
        const mirar = cierresParaMirar(filas).filter((x) => { const f = filas.find((y) => y.id === x.id); return ver.includes(f) || (periodo ? (!a.desde || f.fecha >= a.desde) && (!a.hasta || f.fecha <= a.hasta) : !conteo || Date.parse(f.ts) > Date.parse(conteo.ts)) })
        salida.push({
          sucursal: s.nombre,
          tiene_que_quedar: queda == null ? undefined : aPesos(queda),
          falta_contar: conteo ? undefined : 'Todavía no hay un conteo: preguntale cuánto efectivo retirado tiene hoy de ' + s.nombre + ' y anotalo con que=conteo. Lo de abajo es lo que se movió en el último mes, no un saldo.',
          ultimo_conteo: conteo ? { cuando: horaLocal(conteo.ts), contado: aPesos(conteo.importe) } : undefined,
          movido: Object.fromEntries(Object.entries(suma).map(([k, v]) => [k, aPesos(v)])),
          para_mirar: mirar.length ? mirar.slice(0, 15) : undefined,
          sucursal_id: a.limite ? s.sucursal_id : undefined,
          mostrando: ver.length > limite ? limite + ' de ' + ver.length + ': achicá las fechas para ver el resto' : undefined,
          movimientos: ver.slice(0, limite).map((f) => ({ id: f.id, cuando: ['pago', 'gasto'].includes(f.que) ? f.fecha : horaLocal(f.ts), que: f.que, detalle: f.detalle || undefined, importe: aPesos(f.importe) }))
        })
      }
      return texto({
        total_en_efectivo: lista.length > 1 && total != null ? aPesos(total) : undefined,
        aviso: alDia ? undefined : 'No se pudo traer lo último de las cajas: puede faltar lo de los últimos minutos.',
        no_incluye: 'La plata que se saca del cajón en medio de un turno (retiros): casi siempre son pagos del local.',
        sucursales: salida
      })
    }
  }

  h.efectivo_anotar = {
    descripcion: 'Anota algo del efectivo ya retirado. conteo: cuánto tiene ahora (TODO lo retirado de esa sucursal, incluidos sobres y caja fuerte, no el cajón); personal: lo usó para algo suyo; deposito: lo llevó al banco o a Mercado Pago; otra_salida: otra cosa (cambio para el cajón, retiro de un socio); ingreso: efectivo que entró y no vino de un cierre; descartar: un movimiento que no va (un cierre contado dos veces o algo anotado mal). NO uses esto para pagarle a un proveedor ni para gastos o sueldos: van con pago_proveedor o gasto_cargar con medio efectivo y se restan solos.' + PASOS,
    campos: {
      sucursal: { tipo: 'texto', desc: 'De qué sucursal es esa plata' },
      que: { tipo: 'opcion', opciones: ['conteo', 'personal', 'deposito', 'otra_salida', 'ingreso', 'descartar'], desc: 'Qué se anota' },
      importe: { tipo: 'numero', opcional: true, desc: 'En pesos (no va en descartar)' },
      detalle: { tipo: 'texto', opcional: true, desc: 'De qué fue o quién se la llevó. Obligatorio menos en conteo y deposito; en descartar, el motivo' },
      fecha: { tipo: 'fecha', opcional: true, desc: 'Qué día fue AAAA-MM-DD (sin esto, hoy). El conteo es siempre de ahora' },
      id: { tipo: 'texto', opcional: true, desc: 'Solo para descartar: el id del movimiento en efectivo_ver' },
      confirmado: CONFIRMADO,
      repetir: REPETIR
    },
    async correr (a) {
      const [s] = await mias(a.sucursal || '?')
      const ahora = new Date().toISOString()
      const hoy = diaLocal(ahora)
      const detalle = String(a.detalle || '').trim().slice(0, 200)
      await juntar()
      const filas = await filasDe(s, ultimoMes())
      const { conteo, queda } = saldoEfectivo(filas)
      const previa = (que, ver) => texto(Object.assign({ TODAVIA_NO_SE_MANDO_NADA: 'Mostrale esto al usuario y preguntale si está bien. Si dice que sí, repetí la llamada igual con confirmado=true.', que_se_va_a_hacer: que }, ver))

      if (a.que === 'descartar') {
        if (!a.id || !detalle) throw new Error('Para descartar faltan el id y el motivo')
        const [f] = await rest('pos_efectivo?select=*&sucursal_id=eq.' + q(s.sucursal_id) + '&id=eq.' + q(a.id))
        if (!f || f.anulado) throw new Error('No encontré ese movimiento en ' + s.nombre)
        if (f.descartado) throw new Error('Ese movimiento ya estaba descartado')
        if (f.que === 'pago' || f.que === 'gasto') throw new Error('Ese pago está cargado en la caja: si está mal, se anula con anular y se saca solo de acá')
        const nuevo = saldoEfectivo(filas.map((x) => x.id === f.id ? { ...x, descartado: detalle } : x)).queda
        const que = 'No contar: ' + NOMBRE[f.que] + ' ' + pesos(f.importe) + ' del ' + f.fecha + (f.detalle ? ' (' + f.detalle + ')' : '')
        const ver = { sucursal: s.nombre, motivo: detalle, quedaba: queda == null ? undefined : aPesos(queda), queda: nuevo == null ? undefined : aPesos(nuevo) }
        if (!a.confirmado) return previa(que, ver)
        const r = await rest('pos_efectivo?sucursal_id=eq.' + q(s.sucursal_id) + '&id=eq.' + q(f.id) + '&descartado=is.null', { metodo: 'PATCH', cuerpo: { descartado: detalle }, prefer: 'return=representation' })
        if (!r.length) throw new Error('Ese movimiento cambió recién: volvé a mirar efectivo_ver')
        return texto(Object.assign({ hecho: true, mensaje: que + '.' }, ver))
      }

      const importe = Math.round(Number(a.importe) * 100)
      const esConteo = a.que === 'conteo'
      if (a.importe == null || !Number.isSafeInteger(importe) || (esConteo ? importe < 0 : importe <= 0)) throw new Error('Falta el importe')
      if (a.que === 'personal' && !s.personales) throw new Error('El efectivo de ' + s.nombre + ' es solo del local: si se lo llevó un socio, va como otra_salida y en detalle quién.')
      if (!detalle && !['conteo', 'deposito'].includes(a.que)) throw new Error('Falta el detalle: de qué fue')
      if (a.fecha && (!esFecha(a.fecha) || a.fecha > hoy)) throw new Error('La fecha no es válida o es futura')
      if (esConteo && a.fecha && a.fecha !== hoy) throw new Error('El conteo es de lo que hay ahora: no lleva fecha')
      const fecha = a.fecha || hoy
      const conSigno = esConteo || a.que === 'ingreso' ? importe : -importe

      const iguales = filas.filter((f) => !f.anulado && !f.descartado && f.que === a.que && Number(f.importe) === conSigno && Date.parse(f.creado) > Date.now() - 15 * 60000)
      if (iguales.length && !a.repetir && a.confirmado) throw new Error('Eso mismo ya se anotó hace unos minutos. Si el usuario quiere anotarlo otra vez, repetir=true.')

      let que, ver
      if (esConteo) {
        const dif = queda == null ? null : importe - queda
        que = 'Anotar que hoy hay ' + pesos(importe) + ' de efectivo retirado de ' + s.nombre
        ver = queda == null
          ? { es_el_primero: 'Desde ahora se suma cada cierre y se resta cada pago en efectivo.' }
          : { tenia_que_haber: aPesos(queda), contado: aPesos(importe), diferencia: aPesos(dif), resultado: dif === 0 ? 'Cierra justo' : (dif < 0 ? 'Faltan ' : 'Sobran ') + pesos(Math.abs(dif)) + ': antes de anotarlo mirá con el usuario si falta cargar algo' }
        ver.incluye = 'Todo lo entregado en los cierres hasta este momento: tiene que estar contado también lo que quedó en el local fuera del cajón.'
      } else {
        const parecido = conSigno < 0 ? filas.filter((f) => !f.anulado && ['pago', 'gasto'].includes(f.que) && Number(f.importe) === conSigno && f.fecha >= correrDia(fecha, -2) && f.fecha <= correrDia(fecha, 2)) : []
        const cuenta = conteo && (fecha > diaLocal(conteo.ts) || (fecha === diaLocal(conteo.ts)))
        que = 'Anotar ' + { personal: 'algo personal', deposito: 'un depósito', otra_salida: 'una salida', ingreso: 'un ingreso' }[a.que] + ' de ' + pesos(importe) + ' en el efectivo de ' + s.nombre + (detalle ? ': ' + detalle : '')
        ver = {
          fecha,
          quedaba: queda == null ? undefined : aPesos(queda),
          queda: queda == null ? undefined : aPesos(cuenta ? queda + conSigno : queda),
          no_cambia_el_saldo: conteo && !cuenta ? 'Es de antes del último conteo (' + horaLocal(conteo.ts) + '): ya está adentro de lo contado.' : undefined,
          falta_contar: conteo ? undefined : 'Todavía no hay un conteo inicial, así que no hay saldo.',
          ojo: conteo && cuenta && queda + conSigno < 0 ? 'Según la cuenta no alcanza el efectivo.' : undefined,
          puede_estar_repetido: parecido.length ? parecido.map((f) => f.detalle + ' ' + pesos(-f.importe) + ' el ' + f.fecha) : undefined
        }
      }
      if (!a.confirmado) return previa(que, ver)
      await rest('pos_efectivo', { metodo: 'POST', prefer: 'return=minimal', cuerpo: { sucursal_id: s.sucursal_id, id: 'mano:' + crypto.randomUUID(), que: a.que, fecha, ts: fecha === hoy ? ahora : fecha + 'T15:00:00Z', importe: conSigno, detalle: detalle || null, datos: esConteo ? { esperado: queda } : null } })
      return texto(Object.assign({ hecho: true, mensaje: que + '.' }, ver))
    }
  }

  return { h, quedaria }
}
