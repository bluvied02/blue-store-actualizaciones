// LA PLATA QUE SALE POR MERCADO PAGO (solo el dueño de esos movimientos)
//
// Los movimientos los trae la funcion mp-movimientos. Aca se miran y se aclara
// de quien es cada uno: el pago de una boleta, un gasto, algo personal o un
// pase entre cuentas propias. Aclarar NO mueve plata: ya salio.
//
// Regla del primer mes (decision de Pablo, 27-12-2026): siempre se propone y el
// da el si. Si el importe no coincide justo con una boleta, se le pregunta.

import { aPesos, horaLocal, sinAcentos } from './formato.mjs'

const aCentavos = (p) => Math.round(Number(p) * 100)
const pesos = (c) => '$' + (Math.round(Number(c) || 0) / 100).toLocaleString('es-AR', { maximumFractionDigits: 2 })
const esFecha = (f) => /^\d{4}-\d{2}-\d{2}$/.test(f || '') && !isNaN(Date.parse(f + 'T00:00:00Z'))
const diaLocal = (iso) => new Date(Date.parse(iso) - 3 * 3600000).toISOString().slice(0, 10)
const correrDia = (f, n) => new Date(Date.parse(f + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
const q = encodeURIComponent
const CUENTAS = ['alberdi', 'duffy']
const COMO = { sin_aclarar: 'sin aclarar', anotando: 'a medio anotar', anotado: 'anotado', ya_estaba: 'ya estaba cargado', personal: 'personal', propia: 'entre cuentas propias' }
const FALTA_NUBE = 'Todavía no está conectado Mercado Pago: falta preparar la nube (docs/panel-supabase-pagos-mp.sql).'

export function herramientasSalidas ({ db, sucursales, dato, texto, mandar, aviso, CATEGORIAS_GASTO, CONFIRMADO, PASOS }) {
  const h = {}

  async function leer (ruta) {
    try { return (await db.rest(ruta)) || [] } catch (e) {
      if (e.status === 404 || /pos_mp_/.test(e.message)) throw new Error(FALTA_NUBE)
      throw e
    }
  }

  const deudasDe = async (sucursalId) => (await dato({ sucursal_id: sucursalId }, 'deudas')) || {}
  const mostrarDestino = (m) => !m.destino ? 'Mercado Pago no dice a quién' : m.destino.startsWith('mp:') ? 'otra cuenta de Mercado Pago (' + m.destino.slice(3) + ')' : 'CBU/CVU terminado en ' + m.destino.slice(-4)

  // Un pago parecido ya cargado a mano: mismo importe y hasta tres dias de diferencia.
  function yaCargado (m, deudas, proveedor) {
    const dia = diaLocal(m.fecha)
    return (deudas.pagos || []).filter((p) => p.importe === m.importe && p.fecha >= correrDia(dia, -3) && p.fecha <= correrDia(dia, 3) && (!proveedor || sinAcentos(p.proveedor) === sinAcentos(proveedor)))
  }

  function proponer (m, destino, deudas) {
    const repetido = yaCargado(m, deudas, destino && destino.que === 'proveedor' ? destino.nombre : null)
    if (repetido.length) return { que: 'ya_estaba', porque: 'Hay un pago igual cargado: ' + repetido.map((p) => p.proveedor + ' ' + pesos(p.importe) + ' el ' + p.fecha).join('; ') + '. Preguntale si es este mismo.' }
    if (!destino) return undefined
    if (destino.que === 'personal' || destino.que === 'propia') return { que: destino.que, porque: 'Las otras veces a ' + destino.nombre + ' fue así' }
    if (destino.que === 'gasto') return { que: 'gasto', categoria: destino.categoria, detalle: destino.nombre }
    const debe = (deudas.pendientes || []).filter((d) => destino.proveedor_id ? d.proveedorId === destino.proveedor_id : sinAcentos(d.proveedor) === sinAcentos(destino.nombre))
      .sort((a, b) => String(a.vence).localeCompare(String(b.vence)))
    const boleta = (d) => ({ deuda_id: d.id, comprobante: d.comprobante || undefined, vence: d.vence, debe: aPesos(d.saldo) })
    const justas = debe.filter((d) => d.saldo === m.importe)
    if (justas.length === 1) return { que: 'boletas', proveedor: destino.nombre, coincide_justo: true, boleta: boleta(justas[0]) }
    return { que: 'boletas', proveedor: destino.nombre, coincide_justo: false, preguntar: justas.length ? 'Hay ' + justas.length + ' boletas por ese mismo importe: preguntale cuál es' : debe.length ? 'Ninguna boleta es de ese importe: preguntale a cuál o cuáles va' : 'No figura ninguna boleta pendiente de este proveedor en esa sucursal', boletas: debe.slice(0, 15).map(boleta) }
  }

  // Las ordenes que la caja rechazo: el movimiento dice "anotado" pero no quedo.
  async function rechazadas (movs) {
    const ids = movs.flatMap((m) => m.estado === 'anotado' ? m.ordenes || [] : [])
    const mapa = new Map()
    for (let i = 0; i < ids.length; i += 60) {
      for (const o of await db.rest('pos_ordenes?select=id,estado,resultado&id=in.(' + ids.slice(i, i + 60).map(q).join(',') + ')') || []) mapa.set(o.id, o)
    }
    return mapa
  }

  h.plata_que_salio = {
    descripcion: 'La plata que salió de las cuentas de Mercado Pago (transferencias y pagos): cuándo, cuánto, a quién y en qué quedó anotada. Sirve para "¿a quién le transferí?", "¿en qué se fue la plata?" y para ver qué falta aclarar. Cuando ya se conoce el destino trae una propuesta (qué boleta es): mostrásela y anotala con plata_aclarar solo si dice que sí. No es al instante: una transferencia puede tardar unas horas en aparecer. No incluye pagos en efectivo.',
    soloLeer: true,
    campos: {
      desde: { tipo: 'fecha', opcional: true, desc: 'AAAA-MM-DD (sin esto, los últimos 30 días)' },
      hasta: { tipo: 'fecha', opcional: true, desc: 'AAAA-MM-DD (sin esto, hoy)' },
      cuenta: { tipo: 'opcion', opciones: CUENTAS, opcional: true, desc: 'alberdi = cuenta de Pablo; duffy = cuenta de Gabriel' },
      ver: { tipo: 'opcion', opciones: ['todo', 'sin_aclarar'], opcional: true, desc: 'sin_aclarar: solo lo que falta decir de quién es' }
    },
    // a.limite: lo usa la pantalla Movimientos, que muestra todo.
    async correr (a) {
      const limite = a.limite || 100
      const hoy = diaLocal(new Date().toISOString())
      const hasta = a.hasta || hoy
      const desde = a.desde || correrDia(hasta, -30)
      if (!esFecha(desde) || !esFecha(hasta) || desde > hasta) throw new Error('Las fechas no son válidas')
      const cuentas = await leer('pos_mp_cuentas?select=cuenta,titular,sucursal_id,desde,leido_hasta,error&order=cuenta')
      if (!cuentas.length) throw new Error('Este usuario no tiene cuentas de Mercado Pago para ver.')
      const filtro = 'pos_mp_movimientos?select=*&devuelta=is.false&fecha=gte.' + q(desde + 'T03:00:00Z') + '&fecha=lt.' + q(correrDia(hasta, 1) + 'T03:00:00Z') + (a.cuenta ? '&cuenta=eq.' + a.cuenta : '')
      const [movs, destinos, sucs] = [[], await leer('pos_mp_destinos?select=*'), await sucursales()]
      for (let i = 0; i < 5000; i += 1000) {
        const f = await leer(filtro + '&order=fecha.desc,source_id&limit=1000&offset=' + i)
        movs.push(...f)
        if (f.length < 1000) break
      }
      const nombreSuc = (id) => (sucs.find((s) => s.sucursal_id === id) || {}).nombre
      const deDestino = new Map(destinos.map((d) => [d.cuenta + '|' + d.destino, d]))
      const deudas = {}
      for (const id of new Set(cuentas.map((c) => c.sucursal_id).concat(destinos.map((d) => d.sucursal_id)).filter(Boolean))) deudas[id] = await deudasDe(id)
      const ordenes = await rechazadas(movs)

      const filas = movs.map((m) => {
        const c = cuentas.find((x) => x.cuenta === m.cuenta) || {}
        const d = deDestino.get(m.cuenta + '|' + m.destino)
        const mal = (m.estado === 'anotado' ? m.ordenes || [] : []).map((id) => ordenes.get(id)).filter((o) => o && o.estado === 'error')
        const falta = m.estado === 'sin_aclarar' || m.estado === 'anotando' || mal.length > 0
        const suc = m.sucursal_id || (d && d.sucursal_id) || c.sucursal_id
        return {
          falta,
          estado: mal.length ? 'la caja lo rechazó' : COMO[m.estado],
          importe: m.importe,
          fila: {
            movimiento: m.cuenta + ':' + m.source_id,
            cuando: horaLocal(m.fecha),
            cuenta: m.cuenta,
            importe: aPesos(m.importe),
            a_quien: d ? d.nombre : mostrarDestino(m),
            descripcion: m.descripcion || undefined,
            estado: mal.length ? 'la caja lo rechazó' : COMO[m.estado],
            rechazo: mal.length ? mal.map((o) => (o.resultado && o.resultado.error) || 'sin detalle').join('; ') : undefined,
            sucursal: ['personal', 'propia'].includes(m.estado) ? undefined : nombreSuc(suc),
            anotado_como: m.detalle || undefined,
            propuesta: m.estado === 'sin_aclarar' ? proponer(m, d, deudas[suc] || {}) : undefined
          }
        }
      })
      const totales = {}
      for (const f of filas) { const t = totales[f.estado] || (totales[f.estado] = { cuantos: 0, total: 0 }); t.cuantos++; t.total += f.importe }
      const elegidas = a.ver === 'sin_aclarar' ? filas.filter((f) => f.falta) : filas
      return texto({
        desde,
        hasta,
        cuentas: cuentas.filter((c) => !a.cuenta || c.cuenta === a.cuenta).map((c) => ({ cuenta: c.cuenta, titular: c.titular, leido_hasta: c.leido_hasta ? horaLocal(c.leido_hasta) : 'todavía no se leyó (empieza el ' + diaLocal(c.desde) + ')', problema: c.error || undefined })),
        total: aPesos(filas.reduce((s, f) => s + f.importe, 0)),
        por_estado: Object.fromEntries(Object.entries(totales).map(([k, t]) => [k, { cuantos: t.cuantos, total: aPesos(t.total) }])),
        mostrando: elegidas.length > limite ? limite + ' de ' + elegidas.length + ' (los más nuevos): achicá las fechas para ver el resto' : undefined,
        movimientos: elegidas.slice(0, limite).map((f) => f.fila)
      })
    }
  }

  h.plata_aclarar = {
    descripcion: 'Aclara de quién es un movimiento de plata_que_salio y lo anota. que=boletas: es el pago de una o varias boletas de A pagar (los importes tienen que sumar justo el movimiento); gasto: un gasto del local (alquiler, luz, sueldos); ya_estaba: ese pago ya se había cargado a mano; personal: cosa personal; propia: pase entre cuentas propias. NO mueve plata: ya salió. Recuerda de quién es esa cuenta para la próxima. No uses pago_proveedor ni gasto_cargar para algo que está en plata_que_salio: quedaría dos veces.' + PASOS,
    campos: {
      movimiento: { tipo: 'texto', desc: 'El campo movimiento de plata_que_salio' },
      que: { tipo: 'opcion', opciones: ['boletas', 'gasto', 'ya_estaba', 'personal', 'propia'], desc: 'Qué fue' },
      pagos: { tipo: 'lista', opcional: true, desc: 'Si es boletas: a cuáles va', item: { deuda_id: { tipo: 'texto', desc: 'El id de la deuda' }, importe: { tipo: 'numero', opcional: true, desc: 'En pesos; sin esto, todo lo que falta de esa boleta' } } },
      categoria: { tipo: 'opcion', opciones: CATEGORIAS_GASTO, opcional: true, desc: 'Si es gasto' },
      detalle: { tipo: 'texto', opcional: true, desc: 'De qué fue (obligatorio si es gasto)' },
      a_quien: { tipo: 'texto', opcional: true, desc: 'Nombre de quien recibió, para reconocerlo la próxima (en boletas se usa el proveedor)' },
      sucursal: { tipo: 'texto', opcional: true, desc: 'Solo si es de otra sucursal que la de la cuenta' },
      recordar: { tipo: 'booleano', opcional: true, desc: 'false: no recordar esa cuenta (cuando a veces es una cosa y a veces otra)' },
      confirmado: CONFIRMADO
    },
    async correr (a) {
      const [cuentaId, sourceId] = String(a.movimiento || '').split(':')
      if (!CUENTAS.includes(cuentaId) || !sourceId) throw new Error('Ese movimiento no es válido: copialo de plata_que_salio')
      const deEste = 'cuenta=eq.' + q(cuentaId) + '&source_id=eq.' + q(sourceId)
      const [m] = await leer('pos_mp_movimientos?select=*&' + deEste)
      const [cuenta] = await leer('pos_mp_cuentas?select=*&cuenta=eq.' + q(cuentaId))
      if (!m || !cuenta) throw new Error('No encontré ese movimiento')
      if (m.devuelta) throw new Error('Esa plata volvió a la cuenta: no hay nada que anotar')

      // Se puede volver a aclarar solo si la caja rechazo TODO lo que se mando.
      const antes = m.estado
      let seCorto = ''
      if (m.estado === 'anotado') {
        const ordenes = await rechazadas([m])
        const suyas = m.ordenes || []
        if (!suyas.length || !suyas.every((id) => (ordenes.get(id) || {}).estado === 'error')) throw new Error('Ese movimiento ya está anotado (' + (m.detalle || 'sin detalle') + '). Si está mal, primero hay que anular el pago o el gasto.')
      } else if (m.estado === 'anotando') {
        // Se corto entre tomarlo y anotar la orden: si la orden salio, se termina
        // de marcar; si no, se puede aclarar de nuevo.
        if (m.aclarado && Date.now() - Date.parse(m.aclarado) < 2 * 60000) throw new Error('Ese movimiento se está anotando en este momento: probá de nuevo en un par de minutos.')
        const salieron = (await db.rest('pos_ordenes?select=id,tipo,datos,estado,sucursal_id&datos-%3E%3Ecomprobante=eq.' + q('MP ' + sourceId))).filter((o) => o.estado !== 'error')
        seCorto = '&aclarado=' + (m.aclarado ? 'eq.' + q(m.aclarado) : 'is.null')
        if (salieron.length) {
          const g = salieron[0]
          const que = g.tipo === 'gasto' ? g.datos.categoria + ': ' + g.datos.detalle : 'Pago a proveedor'
          const mensaje = 'Lo de ' + pesos(m.importe) + ' ya se había mandado a la caja (' + que + '): queda como anotado, sin mandarlo otra vez.'
          if (!a.confirmado) return texto({ TODAVIA_NO_SE_MANDO_NADA: 'Contale esto al usuario. Si dice que sí, repetí la llamada igual con confirmado=true.', que_se_va_a_hacer: mensaje })
          await db.rest('pos_mp_movimientos?' + deEste + '&estado=eq.anotando' + seCorto, { metodo: 'PATCH', cuerpo: { estado: 'anotado', ordenes: salieron.map((o) => o.id), sucursal_id: g.sucursal_id, detalle: que, aclarado: new Date().toISOString() }, prefer: 'return=minimal' })
          return texto({ hecho: true, mensaje })
        }
      }

      const sucs = await sucursales()
      const suc = a.sucursal ? sucs.filter((s) => s.sucursal_id === a.sucursal || sinAcentos(s.nombre).includes(sinAcentos(a.sucursal))) : sucs.filter((s) => s.sucursal_id === cuenta.sucursal_id)
      if (suc.length !== 1) throw new Error('No sé de qué sucursal es. Son: ' + sucs.map((s) => s.nombre).join(', '))
      const s = suc[0]
      const dia = diaLocal(m.fecha)
      const comprobante = 'MP ' + sourceId
      let ordenes = []; let detalle; let ver; let destino = null

      if (a.que === 'boletas') {
        if (!a.pagos || !a.pagos.length) throw new Error('Falta a qué boleta va. Los deuda_id están en la propuesta o en ver_datos deudas.')
        if (new Set(a.pagos.map((p) => p.deuda_id)).size !== a.pagos.length) throw new Error('Hay una boleta repetida')
        const deudas = await deudasDe(s.sucursal_id)
        const filas = a.pagos.map((p) => {
          const d = (deudas.pendientes || []).find((x) => x.id === p.deuda_id)
          if (!d) throw new Error('La boleta ' + p.deuda_id + ' no está pendiente en ' + s.nombre)
          const importe = p.importe == null ? d.saldo : aCentavos(p.importe)
          if (!(importe > 0) || importe > d.saldo) throw new Error('De esa boleta de ' + d.proveedor + ' se deben ' + pesos(d.saldo))
          return { d, importe }
        })
        if (new Set(filas.map((f) => f.d.proveedorId)).size > 1) throw new Error('Las boletas son de proveedores distintos: una transferencia es para uno solo')
        const total = filas.reduce((x, f) => x + f.importe, 0)
        if (total !== m.importe) throw new Error('El movimiento es de ' + pesos(m.importe) + ' y las boletas suman ' + pesos(total) + '. Preguntale al usuario cómo se reparte' + (total < m.importe ? ' o si falta cargar una boleta.' : ': puede ser una parte.'))
        const prov = filas[0].d
        ordenes = filas.map(({ d, importe }) => ({ tipo: 'deuda_pagar', datos: { deudaId: d.id, importe, medio: 'mercado_pago', fecha: dia, comprobante } }))
        detalle = 'Pago a ' + prov.proveedor + (filas.some((f) => f.d.comprobante) ? ', boleta ' + filas.map((f) => f.d.comprobante || 's/n').join(', ') : '')
        ver = { pagos: filas.map(({ d, importe }) => ({ proveedor: d.proveedor, comprobante: d.comprobante || undefined, vence: d.vence, se_debia: aPesos(d.saldo), se_paga: aPesos(importe), queda_debiendo: aPesos(d.saldo - importe) })) }
        const rep = yaCargado(m, deudas, prov.proveedor)
        if (rep.length) ver.ojo_puede_estar_repetido = 'Ya hay un pago a ' + prov.proveedor + ' por ese importe el ' + rep.map((p) => p.fecha).join(', ') + '. Preguntale al usuario si es el mismo: en ese caso va que=ya_estaba.'
        destino = { que: 'proveedor', nombre: prov.proveedor, proveedor_id: prov.proveedorId, categoria: null }
      } else if (a.que === 'gasto') {
        const d = String(a.detalle || '').trim().slice(0, 200)
        if (!a.categoria || !d) throw new Error('Para un gasto faltan la categoría y el detalle')
        if (a.categoria === 'Mercadería y proveedores') throw new Error('Si es de un proveedor, va con que=boletas (cargando antes la boleta con deuda_cargar si falta)')
        ordenes = [{ tipo: 'gasto', datos: { categoria: a.categoria, detalle: d, importe: m.importe, medio: 'mercado_pago', fecha: dia, comprobante } }]
        detalle = a.categoria + ': ' + d
        ver = { categoria: a.categoria, detalle: d }
        destino = { que: 'gasto', nombre: String(a.a_quien || d).slice(0, 80), categoria: a.categoria }
      } else {
        if (a.que === 'personal' && !cuenta.personales) throw new Error('De la cuenta de ' + cuenta.titular + ' sale solo plata de ' + s.nombre + ': no se puede marcar como personal')
        detalle = String(a.detalle || a.a_quien || '').trim().slice(0, 200) || null
        ver = { queda: COMO[a.que], detalle: detalle || undefined }
        if (a.que !== 'ya_estaba' && a.a_quien) destino = { que: a.que, nombre: String(a.a_quien).slice(0, 80) }
      }

      const recuerda = destino && m.destino && a.recordar !== false
      const que = (ordenes.length ? 'Anotar en ' + s.nombre + ' ' : 'Marcar ') + 'el movimiento de ' + pesos(m.importe) + ' del ' + dia + ': ' + (detalle || COMO[a.que])
      const resumen = Object.assign({ cuenta: cuentaId, fue_a: mostrarDestino(m) }, ver, recuerda ? { se_recuerda: mostrarDestino(m) + ' = ' + destino.nombre } : {})
      if (!a.confirmado) return texto(Object.assign({ TODAVIA_NO_SE_MANDO_NADA: 'Mostrale esto al usuario y preguntale si está bien. Si dice que sí, repetí la llamada igual con confirmado=true.', que_se_va_a_hacer: que }, resumen))

      // Primero se toma el movimiento: si otra conversacion lo aclaro recien, no
      // se anota dos veces.
      const cambiar = (cambio, estado, mas = '') => db.rest('pos_mp_movimientos?' + deEste + '&estado=eq.' + estado + mas, { metodo: 'PATCH', cuerpo: cambio, prefer: 'return=representation' })
      const final = { sucursal_id: ['personal', 'propia'].includes(a.que) ? null : s.sucursal_id, detalle, aclarado: new Date().toISOString() }
      const tomado = await cambiar(ordenes.length ? { estado: 'anotando', aclarado: final.aclarado } : Object.assign({ estado: a.que, ordenes: null }, final), antes, seCorto)
      if (!tomado || !tomado.length) throw new Error('Ese movimiento cambió recién: volvé a mirar plata_que_salio')
      let ids = []
      if (ordenes.length) {
        try { ids = await mandar(s, ordenes) } catch (e) {
          // Si la nube contesto que no, no salio nada y se suelta. Sin respuesta
          // no se sabe: queda "a medio anotar" para revisarlo.
          if (e.status || /ya se mandó/.test(e.message)) await cambiar({ estado: antes === 'anotando' ? 'sin_aclarar' : antes }, 'anotando')
          throw e
        }
        await cambiar(Object.assign({ estado: 'anotado', ordenes: ids }, final), 'anotando')
      }
      if (recuerda) await db.rest('pos_mp_destinos?on_conflict=cuenta,destino', { metodo: 'POST', prefer: 'resolution=merge-duplicates,return=minimal', cuerpo: Object.assign({ cuenta: cuentaId, destino: m.destino, sucursal_id: final.sucursal_id, proveedor_id: null, categoria: null, actualizado: final.aclarado }, destino) })
      return texto(ids.length
        ? Object.assign({ mandado: true, ordenes: ids, mensaje: que + '. La caja de ' + s.nombre + ' lo aplica en alrededor de un minuto.' + await aviso(s), siguiente: 'Mirá estado_ordenes antes de decir que quedó hecho.' }, resumen)
        : Object.assign({ hecho: true, mensaje: que + '.' }, resumen))
    }
  }

  return h
}
