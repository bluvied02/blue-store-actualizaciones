'use strict'
// EL INICIO DEL DUEÑO
//
//   - Para hacer hoy: lo pendiente de TODAS las sucursales, y cada cosa abre
//     la pantalla y la sucursal donde se resuelve.
//   - Los numeros, los que se eligieron y en ese orden.
//   - El objetivo de ventas del mes y las sucursales una al lado de la otra.

// --- para hacer hoy ------------------------------------------------------------------

const plural = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios)

// Todas las tareas, lo urgente primero. 'dejar': se puede sacar por hoy (lo que
// es plata o un problema no se puede esconder).
async function tareasDeHoy (resumenes) {
  const leer = (k) => leerDatos(k).catch(() => ({}))
  const [anul, pagosCta, deudas, precios, pedidos, encargos, boletas, malClaude, sinBoleta, aclarar] = await Promise.all([
    leer('anulaciones'), leer('pagos_cuenta_pendientes'), leer('deudas'), leer('precios_pendientes'), leer('pedidos_compra'), leer('encargos'),
    boletasParaRevisar().catch(() => []), noEntroDeClaude().catch(() => []), sinBoletaPorSucursal().catch(() => []), plataSinAclarar().catch(() => null)
  ])
  const varias = S.sucursales.length > 1
  const lista = []
  const sumar = (orden, id, tono, ic, titulo, sub, fn, dejar) => lista.push({ orden, id, tono, ic, titulo, sub, fn, dejar: !!dejar })
  const abrir = (suc, seccionId, params) => () => { if (suc !== S.sucursal) cambiarSucursalSinPintar(suc); ir(seccionId, params || {}) }

  const fallaron = (S.fallidas || []).length + (S.hechas || []).filter((o) => o.estado !== 'aplicada' && !o.visto && !o.silencioso).length
  if (fallaron) sumar(0, 'fallaron', 'mal', 'nube', plural(fallaron, 'cosa que mandaste no entró', 'cosas que mandaste no entraron'), 'Tocá para ver por qué y volver a cargarlas', () => ir('mandado'))
  if (malClaude.length) sumar(1, 'claude', 'mal', 'claude', malClaude.length === 1 ? 'Algo que mandó Claude no entró' : malClaude.length + ' cosas que mandó Claude no entraron', malClaude.length === 1 && malClaude[0].error ? malClaude[0].texto + ': ' + malClaude[0].error : 'Tocá para ver por qué', () => ir('mandado', { filtro: 'claude' }))
  for (const x of boletas) sumar(5, 'boletas|' + x.id, 'info', 'recibir', textoBoletas(x), subBoletas(x), () => abrirBoletas(x))
  for (const x of sinBoleta) sumar(6, 'sinboleta|' + x.id, 'info', 'recibir', x.lista.length === 1 ? 'Mercadería que espera la boleta' : x.lista.length + ' recepciones esperan la boleta', x.nombre + ' · ya están en el stock, faltan los costos', () => hojaSinBoleta(x.id, x.lista), true)
  if (aclarar && aclarar.cuantas) sumar(5, 'aclarar', 'alerta', 'pasar', plural(aclarar.cuantas, 'transferencia sin aclarar', 'transferencias sin aclarar') + ': ' + plata(aclarar.total), 'Decí a quién le pagaste', () => ir('plata', { ver: 'aclarar' }))

  const hoy = hoyISO()
  for (const f of resumenes.filter((x) => S.sucursales.some((y) => y.id === x.sucursal_id))) {
    const suc = f.sucursal_id
    const d = f.datos || {}
    const donde = (texto) => (varias ? f.nombre + (texto ? ' · ' : '') : '') + texto
    const atraso = Date.now() - new Date(f.actualizado).getTime()
    if (atraso > 10 * 60000) sumar(2, 'conexion|' + suc, 'mal', 'nube', 'La caja de ' + f.nombre + ' no se conecta', 'Última vez ' + hace(f.actualizado) + '. Los números pueden estar atrasados.', () => hojaConexion())
    else if (d.caja && !d.caja.abierta) sumar(4, 'cerrada|' + suc, 'alerta', 'caja', 'La caja de ' + f.nombre + ' está cerrada', 'Nadie abrió turno', abrir(suc, 'caja'))

    const dd = datosDe(deudas, suc)
    if (dd && dd.vencido) sumar(3, 'vencido|' + suc, 'mal', 'apagar', 'Pagos a proveedores vencidos: ' + plata(dd.vencido), donde('A pagar'), abrir(suc, 'apagar'))
    if (dd && dd.venceHoy) sumar(4, 'vencehoy|' + suc, 'alerta', 'apagar', 'Hoy vence: ' + plata(dd.venceHoy), donde((dd.pendientes || []).filter((p) => p.estado === 'hoy').map((p) => p.proveedor).slice(0, 2).join(', ') || 'A pagar'), abrir(suc, 'apagar'))

    const cta = pagosSinMandar(((datosDe(pagosCta, suc) || {}).pendientes) || [])
    if (cta.length) sumar(3, 'pagoscta|' + suc, 'alerta', 'gastos', plural(cta.length, 'pago de cliente a confirmar', 'pagos de clientes a confirmar') + ': ' + plata(cta.reduce((s, p) => s + p.importe, 0)), donde(cta.length === 1 ? cta[0].cliente + ' · lo cargó ' + (cta[0].usuario || '—') : cta.slice(0, 3).map((p) => p.cliente).join(', ')), () => ir('pagosclientes', { sucursal: suc }))

    const pa = (datosDe(anul, suc) || []).length
    if (pa) sumar(4, 'anular|' + suc, 'alerta', 'ventas', plural(pa, 'venta a cuenta para anular', 'ventas a cuenta para anular'), donde('La pidieron desde la caja'), () => ir('avisos'))

    const ped = datosDe(pedidos, suc) || {}
    const armados = (ped.pedidos || []).filter((p) => p.estado === 'borrador' && p.automatico)
    if (armados.length) sumar(7, 'armados|' + suc, 'alerta', 'reponer', armados.length === 1 ? 'Falta mandar el pedido a ' + armados[0].proveedorNombre : 'Faltan mandar ' + armados.length + ' pedidos', donde(armados.length === 1 ? 'Ya está armado: revisalo y mandalo' : armados.slice(0, 3).map((p) => p.proveedorNombre).join(', ')), abrir(suc, 'reponer'), true)
    const noLlegaron = (ped.pedidos || []).filter((p) => p.atrasado)
    if (noLlegaron.length) sumar(8, 'nollego|' + suc, 'alerta', 'reponer', noLlegaron.length === 1 ? 'No llegó el pedido a ' + noLlegaron[0].proveedorNombre : 'No llegaron ' + noLlegaron.length + ' pedidos', donde('Recibilo o cancelalo'), abrir(suc, 'reponer'), true)

    const enc = ((datosDe(encargos, suc) || {}).abiertos || []).filter((x) => x.para && String(x.para).slice(0, 10) <= hoy)
    if (enc.length) sumar(9, 'encargos|' + suc, 'info', 'pedidos', plural(enc.length, 'encargo para entregar hoy', 'encargos para entregar hoy'), donde(enc.map((x) => (x.cliente || {}).nombre).filter(Boolean).slice(0, 3).join(', ')), abrir(suc, 'encargos'), true)

    const pp = (datosDe(precios, suc) || []).length
    if (pp) sumar(10, 'precios|' + suc, 'alerta', 'gastos', plural(pp, 'precio para revisar', 'precios para revisar'), donde('Subió el costo: decidí si cambiás el precio'), () => hojaPreciosPendientes(suc), true)
    const ve = d.vencimientos || {}
    if (ve.vencidos || ve.urgentes) sumar(11, 'vence|' + suc, 'alerta', 'reloj', [ve.vencidos ? plural(ve.vencidos, 'producto vencido', 'productos vencidos') : '', ve.urgentes ? ve.urgentes + ' por vencer' : ''].filter(Boolean).join(' · '), donde(ve.plataEnRiesgo ? plata(ve.plataEnRiesgo) + ' en riesgo' : 'Vencimientos'), abrir(suc, 'vencimientos'), true)
    const neg = (d.stock || {}).negativos || 0
    if (neg) sumar(12, 'negativos|' + suc, 'alerta', 'faltantes', plural(neg, 'producto en negativo', 'productos en negativo'), donde('Se vendió más de lo que el sistema tenía'), abrir(suc, 'faltantes'), true)
  }
  const esperando = S.cola.length + S.esperando.size
  if (esperando) sumar(20, 'camino', 'info', 'nube', plural(esperando, 'cambio en camino', 'cambios en camino'), S.cola.length ? 'Se mandan cuando vuelva internet' : 'Esperando que la caja lo aplique', () => hojaConexion())
  return lista.sort((a, b) => a.orden - b.orden)
}

const TAREAS_A_LA_VISTA = 3
const tareasDejadas = () => { const x = leerLocal('bs.tareasDejadas', null); return x && x.dia === hoyISO() ? x.ids : [] }

function tarjetaTareas (lista) {
  const zona = el('div', { clase: 'para-hacer' })
  const pintar = () => {
    const dejadas = tareasDejadas()
    const quedan = lista.filter((t) => !t.dejar || !dejadas.includes(t.id))
    const ocultas = lista.length - quedan.length
    const muestra = S.tareasTodas ? quedan : quedan.slice(0, TAREAS_A_LA_VISTA)
    poner(zona,
      el('div', { clase: 'tarjeta-cab' }, el('h3', { estilo: { margin: '4px 0' } }, 'Para hacer hoy' + (quedan.length ? ' (' + quedan.length + ')' : '')),
        ocultas ? el('button', { clase: 'btn chico liso', onclick: () => { guardarLocal('bs.tareasDejadas', null); pintar() } }, 'Mostrar ' + plural(ocultas, 'que dejaste', 'que dejaste')) : null),
      quedan.length
        ? el('div', { clase: 'alertas' }, muestra.map((t) => el('div', { clase: 'alerta-fila ' + t.tono, onclick: t.fn },
          el('span', { clase: 'ico' }, icono(t.ic)), el('div', { clase: 'txt' }, el('b', {}, t.titulo), el('span', { clase: 'sub' }, t.sub)),
          t.dejar ? el('button', { clase: 'btn-ico dejar', 'aria-label': 'Dejar para mañana', title: 'Dejar para mañana', onclick: (ev) => { ev.stopPropagation(); guardarLocal('bs.tareasDejadas', { dia: hoyISO(), ids: tareasDejadas().concat(t.id) }); pintar(); toast('Lo dejamos para mañana') } }, icono('cerrar')) : icono('flecha'))),
        quedan.length > TAREAS_A_LA_VISTA ? el('button', { clase: 'btn ancho', onclick: () => { S.tareasTodas = !S.tareasTodas; pintar() } }, S.tareasTodas ? 'Ver menos' : 'Ver las ' + quedan.length) : null)
        : el('div', { clase: 'alertas' }, el('div', { clase: 'alerta-fila ok', estilo: { cursor: 'default' } }, el('span', { clase: 'ico' }, icono('ok')), el('div', { clase: 'txt' }, el('b', {}, ocultas ? 'Nada más por hoy' : 'No hay nada pendiente')))))
  }
  pintar()
  return zona
}

// --- los numeros -----------------------------------------------------------------------

const NUMEROS = {
  hoy: ['Ventas de hoy', (n) => [plata(n.total), [plural(n.ventas, 'venta · ', 'ventas · '), delta(n.total, n.ayerAEstaHora || null, 'ayer a esta hora')], { alTocar: () => ir('ventas') }]],
  mes: ['Ventas del mes', (n) => [plata(n.mes), delta(n.mes, n.mesAnt || null, 'mes pasado'), { alTocar: () => ir('reportes', { periodo: 'mes' }) }]],
  ganancia: ['Ganancia del mes', (n) => [plata(n.gananciaMes), n.sinCostoMes ? 'estimada · hay días sin costo' : 'estimada, sobre el costo', { alTocar: () => ir('reportes', { periodo: 'mes' }) }]],
  unidades: ['Productos vendidos', (n) => [unidades(n.unid), 'unidades hoy', { alTocar: () => ir('reportes', { periodo: 'hoy' }) }]],
  ticket: ['Ticket promedio', (n) => [plata(n.ventas ? n.total / n.ventas : 0), delta(n.ventas ? n.total / n.ventas : 0, n.ayerVentas ? n.ayerTotal / n.ayerVentas : null, 'ayer'), { alTocar: () => ir('reportes', { periodo: 'hoy' }) }]],
  ultimahora: ['Última hora', (n) => [plata(n.ultimaHora), 'vendido en 60 minutos', { alTocar: () => ir('ventas') }]],
  stock: ['Stock bajo', (n) => [String(n.stockBajo), n.negativos ? n.negativos + ' en negativo' : 'bajo el mínimo', { clase: n.negativos ? 'mal' : n.stockBajo ? 'alerta' : '', alTocar: () => ir('faltantes') }]],
  cobrar: ['Por cobrar', (n) => [plata(n.porCobrar), 'cuentas corrientes', { alTocar: () => ir('clientes') }]],
  pagar: ['Por pagar', (n) => [plata(n.porPagar), n.pagarSemana ? plata(n.pagarSemana) + ' en 7 días' : 'a proveedores', { clase: n.pagarVencido ? 'mal' : '', alTocar: () => ir('apagar') }]],
  caja: ['En la caja', (n) => [n.abiertas.length ? plata(n.enCaja) : 'Cerrada', n.abiertas.length ? 'efectivo · turno de ' + n.abiertas.map((x) => x.usuario).join(', ') : 'sin turno abierto', { clase: n.abiertas.length ? '' : 'alerta', alTocar: () => ir('caja') }]],
  gastos: ['Gastos de hoy', (n) => [plata(n.gastos), 'pagados hoy', { alTocar: () => ir('gastos') }]]
}
const NUMEROS_DE_FABRICA = ['hoy', 'mes', 'ganancia', 'unidades', 'ticket', 'stock', 'cobrar', 'caja', 'gastos']
const numerosElegidos = () => { const l = (leerLocal('bs.numeros', null) || NUMEROS_DE_FABRICA).filter((k) => NUMEROS[k]); return l.length ? l : NUMEROS_DE_FABRICA }

function hojaNumeros () {
  hojaOrdenar({
    titulo: 'Números del inicio',
    detalle: 'Elegí cuáles ver y en qué orden. El primero queda arriba de todo, más grande.',
    todos: Object.keys(NUMEROS),
    nombre: (k) => NUMEROS[k][0],
    elegidos: numerosElegidos(),
    fabrica: NUMEROS_DE_FABRICA,
    alGuardar: (l) => { if (!l.length) return toast('Dejá al menos un número', 'mal'); guardarLocal('bs.numeros', l); return true }
  })
}

// Una lista para elegir y ordenar (los numeros y los accesos rapidos).
function hojaOrdenar ({ titulo, detalle, todos, nombre, icono: ic, elegidos, fabrica, alGuardar }) {
  const zona = el('div', { clase: 'lista' })
  const mover = (i, a) => { elegidos.splice(a, 0, elegidos.splice(i, 1)[0]); pintar() }
  const pintar = () => poner(zona, elegidos.concat(todos.filter((k) => !elegidos.includes(k))).map((k) => {
    const i = elegidos.indexOf(k)
    const esta = i >= 0
    return el('div', { clase: 'item' + (esta ? ' sel' : '') },
      el('button', { clase: 'marca-sel', estilo: { cursor: 'pointer', background: esta ? '' : 'none' }, 'aria-label': (esta ? 'Sacar ' : 'Agregar ') + nombre(k), onclick: () => { elegidos = esta ? elegidos.filter((x) => x !== k) : elegidos.concat([k]); pintar() } }, esta ? icono('ok') : null),
      ic ? el('span', { clase: 'ico', estilo: { color: 'var(--acento)' } }, icono(ic(k))) : null,
      el('div', { clase: 'cuerpo' }, el('b', {}, nombre(k))),
      esta ? el('div', { clase: 'rapidas' },
        el('button', { clase: 'btn-ico', disabled: i === 0, 'aria-label': 'Subir', onclick: () => { if (i > 0) mover(i, i - 1) } }, icono('subir')),
        el('button', { clase: 'btn-ico', disabled: i === elegidos.length - 1, 'aria-label': 'Bajar', onclick: () => { if (i < elegidos.length - 1) mover(i, i + 1) } }, icono('bajar'))) : null)
  }))
  elegidos = elegidos.slice()
  pintar()
  abrirHoja({
    titulo,
    cuerpo: el('div', {}, el('p', { clase: 'sub' }, detalle), zona),
    botones: [
      { texto: 'Volver a los de fábrica', alTocar: () => { elegidos = fabrica.slice(); pintar() } },
      { texto: 'Guardar', primario: true, alTocar: () => { if (!alGuardar(elegidos)) return; cerrarHoja(); if (S.seccion === 'inicio') luegoDeAtras(render) } }
    ]
  })
}

// --- el objetivo del mes ------------------------------------------------------------------

const diasDelMes = (iso) => { const [a, m] = iso.split('-').map(Number); return new Date(a, m, 0).getDate() }

// Lo del mes de una sucursal: vendido, el mes pasado hasta el mismo dia y
// entero, y el objetivo (el que se puso o, si no hay, lo del mes pasado).
function mesDe (hist, hoy, objetivoPuesto) {
  const [a, m, dia] = hoy.split('-').map(Number)
  const ini = hoy.slice(0, 8) + '01'
  const antIni = isoLocal(new Date(a, m - 2, 1))
  const antFin = isoLocal(new Date(a, m - 1, 0))
  const antHasta = antIni.slice(0, 8) + String(Math.min(dia, Number(antFin.slice(8)))).padStart(2, '0')
  const r = { mes: 0, mesAnt: 0, pasado: 0, diasPasado: 0 }
  for (const d of hist || []) {
    if (d.dia >= ini && d.dia <= hoy) r.mes += d.total
    if (d.dia >= antIni && d.dia <= antFin) { r.pasado += d.total; r.diasPasado++ }
    if (d.dia >= antIni && d.dia <= antHasta) r.mesAnt += d.total
  }
  // Con medio mes de datos el mes pasado no sirve de objetivo.
  r.sugerido = r.diasPasado >= 25 ? r.pasado : 0
  r.objetivo = objetivoPuesto || r.sugerido
  r.puesto = !!objetivoPuesto
  return r
}

// Como viene: cuanto falta y cuanto habria que vender por dia, contando hoy.
function ritmo (vendido, vendidoHoy, objetivo, hoy) {
  const dias = diasDelMes(hoy)
  const quedan = dias - Number(hoy.slice(8)) + 1
  const pct = Math.round(vendido * 100 / objetivo)
  return { pct, falta: Math.max(0, objetivo - vendido), quedan, porDia: Math.max(0, objetivo - (vendido - vendidoHoy)) / quedan }
}

function tarjetaObjetivo (partes, hoy) {
  const con = partes.filter((p) => p.m.objetivo)
  const editar = el('button', { clase: 'btn chico liso', onclick: () => hojaObjetivo(partes) }, con.length ? 'Cambiar' : 'Poner')
  if (!con.length) {
    return el('div', { clase: 'tarjeta' }, el('div', { clase: 'tarjeta-cab' }, el('h2', {}, 'Objetivo del mes'), editar),
      el('div', { clase: 'sub' }, 'Todavía no hay un mes pasado completo para calcularlo. Podés ponerlo vos.'))
  }
  const suma = (fn) => con.reduce((s, p) => s + fn(p), 0)
  const objetivo = suma((p) => p.m.objetivo)
  const r = ritmo(suma((p) => p.m.mes), suma((p) => p.hoy), objetivo, hoy)
  const barra = (pct) => el('div', { clase: 'progreso' + (pct >= 100 ? ' listo' : '') }, el('span', { estilo: { width: Math.max(0, Math.min(100, pct)) + '%' } }))
  return el('div', { clase: 'tarjeta' },
    el('div', { clase: 'tarjeta-cab' }, el('h2', {}, 'Objetivo del mes'), editar),
    el('div', { clase: 'objetivo-linea' }, el('b', { clase: 'num' }, r.pct + '%'), el('span', { clase: 'sub' }, plata(suma((p) => p.m.mes)) + ' de ' + plata(objetivo))),
    barra(r.pct),
    el('div', { clase: 'sub' }, r.falta
      ? 'Faltan ' + plata(r.falta) + ': ' + plata(r.porDia) + ' por día' + (r.quedan === 1 ? ', y hoy es el último día.' : ', contando hoy.')
      : '¡Objetivo cumplido! Lo pasaste por ' + plata(suma((p) => p.m.mes) - objetivo) + '.'),
    con.length > 1 ? con.map((p) => { const x = ritmo(p.m.mes, p.hoy, p.m.objetivo, hoy); return el('div', { clase: 'objetivo-suc' }, el('div', { clase: 'objetivo-linea' }, el('span', {}, p.nombre), el('span', { clase: 'sub num' }, x.pct + '%')), barra(x.pct)) }) : null,
    con.length < partes.length ? el('div', { clase: 'sub' }, 'Sin contar ' + partes.filter((p) => !p.m.objetivo).map((p) => p.nombre).join(' y ') + ', que no tiene objetivo.') : null,
    con.some((p) => !p.m.puesto) ? el('div', { clase: 'sub' }, 'Calculado con lo que vendiste el mes pasado.') : null)
}

function hojaObjetivo (partes) {
  const campos = {}
  abrirHoja({
    titulo: 'Objetivo de ventas del mes',
    cuerpo: el('div', {}, el('p', { clase: 'sub' }, 'Cuánto querés vender por mes en cada sucursal. Si lo dejás vacío, se usa lo que vendiste el mes pasado.'),
      partes.map((p) => {
        if (!p.cajaNueva) return el('div', { clase: 'campo' }, p.nombre, el('div', { clase: 'sub' }, 'Falta actualizar esa caja para poder ponerlo.'))
        campos[p.id] = el('input', { type: 'text', inputmode: 'decimal', placeholder: p.m.sugerido ? 'Mes pasado: ' + plata(p.m.sugerido) : 'Ej: 60.000.000', valor: p.m.puesto ? Math.round(p.m.objetivo / 100).toLocaleString('es-AR') : '' })
        return el('label', { clase: 'campo' }, p.nombre + ' ($)', campos[p.id])
      })),
    botones: Object.keys(campos).length ? [{ texto: 'Guardar', primario: true, alTocar: async () => {
      const cambios = []
      for (const p of partes) {
        if (!campos[p.id]) continue
        const txt = campos[p.id].value.trim()
        const n = txt ? aCentavos(txt) : 0
        if (!Number.isFinite(n) || n < 0) return toast('Revisá el importe de ' + p.nombre, 'mal')
        if (n !== (p.m.puesto ? p.m.objetivo : 0)) cambios.push([p, n])
      }
      cerrarHoja()
      if (!cambios.length) return toast('No cambiaste nada')
      for (const [p, n] of cambios) await mandarOrden(p.id, 'objetivo_ventas', { mensual: n }, { texto: 'Objetivo de ' + p.nombre, alTerminar: () => { if (S.seccion === 'inicio' && !S.hojas.length) render() } })
    } }] : []
  })
}

// --- las sucursales, una al lado de la otra ---------------------------------------------------

function tablaSucursales (partes) {
  const filas = [
    ['Hoy', (p) => plata(p.hoy)],
    ['Contra ayer', (p) => delta(p.hoy, p.ayerAEstaHora || null, '') || '—'],
    ['Tickets', (p) => String(p.ventas)],
    ['Promedio', (p) => plata(p.ventas ? p.hoy / p.ventas : 0)],
    ['Este mes', (p) => plata(p.m.mes)],
    ['Mes pasado', (p) => delta(p.m.mes, p.m.mesAnt || null, '') || '—'],
    ['Caja', (p) => (p.caja.abierta ? p.caja.usuario || 'Abierta' : el('span', { clase: 'rojo' }, 'Cerrada'))]
  ]
  return el('div', { clase: 'tarjeta' }, el('h2', {}, 'Las sucursales, lado a lado'),
    el('div', { clase: 'lado-a-lado' }, el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}), partes.map((p) => el('th', { scope: 'col' }, el('button', { clase: 'btn chico liso', onclick: () => { cambiarSucursalSinPintar(p.id); guardarLocal('bs.inicioTodas', false); render() } }, p.nombre))))),
      el('tbody', {}, filas.map(([titulo, fn]) => el('tr', {}, el('th', { scope: 'row' }, titulo), partes.map((p) => el('td', {}, fn(p)))))))))
}

// --- la pantalla ---------------------------------------------------------------------------

async function secInicio () {
  if (esEmpleado()) return secInicioEmpleado()
  if (esEncargado()) return secInicioEncargado()
  // Con mas de una sucursal arranca en Todas.
  const todas = S.sucursales.length > 1 && leerLocal('bs.inicioTodas', true) !== false
  const [resumenes, reps, hists, deudas] = await Promise.all([
    leerResumen(true),
    leerDatos('reportes').catch(() => ({})),
    leerDatos('historial').catch(() => ({})),
    leerDatos('deudas').catch(() => ({}))
  ])
  const tareas = await tareasDeHoy(resumenes)
  const ids = todas ? S.sucursales.map((x) => x.id) : [S.sucursal]
  const filas = resumenes.filter((r) => ids.includes(r.sucursal_id))
  const corte = (datosDe(reps) || {}).horaCorte
  if (corte != null) S.horaCorte = corte
  const hoy = diaDeTrabajo(Date.now())
  const ahora = ordenHora(new Date().getHours())
  // Ayer hasta esta misma hora: si hoy vendio menos, es contra lo comparable.
  const partes = filas.map((f) => {
    const d = f.datos || {}
    const r = datosDe(reps, f.sucursal_id) || {}
    return {
      id: f.sucursal_id,
      nombre: f.nombre,
      cajaNueva: d.objetivoMes !== undefined,
      hoy: d.total || 0,
      ventas: d.ventas || 0,
      caja: d.caja || {},
      ayerAEstaHora: r.ayer ? r.ayer.horas.reduce((s, x, h) => s + (ordenHora(h) <= ahora ? x[0] : 0), 0) : 0,
      ayer: r.ayer || { total: 0, ventas: 0 },
      repMes: r.mes || {},
      m: mesDe(datosDe(hists, f.sucursal_id), hoy, d.objetivoMes || 0)
    }
  })
  const suma = (fn) => filas.reduce((a, f) => a + (fn(f.datos || {}, f.sucursal_id) || 0), 0)
  const sumaP = (fn) => partes.reduce((a, p) => a + (fn(p) || 0), 0)
  const abiertas = partes.map((p) => p.caja).filter((c) => c.abierta)
  const n = {
    total: sumaP((p) => p.hoy),
    ventas: sumaP((p) => p.ventas),
    unid: suma((d) => d.unidades),
    ultimaHora: suma((d) => d.ultimaHora),
    ayerAEstaHora: sumaP((p) => p.ayerAEstaHora),
    ayerTotal: sumaP((p) => p.ayer.total),
    ayerVentas: sumaP((p) => p.ayer.ventas),
    mes: sumaP((p) => p.m.mes),
    mesAnt: sumaP((p) => p.m.mesAnt),
    gananciaMes: sumaP((p) => p.repMes.ganancia),
    sinCostoMes: partes.some((p) => p.repMes.sinCosto),
    stockBajo: suma((d) => (d.stock ? (d.stock.negativos || 0) + (d.stock.bajoMinimo || 0) : 0)),
    negativos: suma((d) => (d.stock ? d.stock.negativos || 0 : 0)),
    porCobrar: suma((d) => (d.deuda ? d.deuda.total : 0)),
    porPagar: ids.reduce((s, id) => s + ((datosDe(deudas, id) || {}).total || 0), 0),
    pagarSemana: ids.reduce((s, id) => { const d = datosDe(deudas, id) || {}; return s + (d.vencido || 0) + (d.venceHoy || 0) + (d.semana || 0) }, 0),
    pagarVencido: ids.some((id) => (datosDe(deudas, id) || {}).vencido),
    abiertas,
    enCaja: abiertas.reduce((s, c) => s + (c.efectivoEsperado || 0), 0),
    gastos: suma((d) => d.gastosDia)
  }
  const chico = (texto, fn) => el('button', { clase: 'btn chico liso', onclick: fn }, texto)
  const accesos = el('div', { clase: 'accesos' }, accesosElegidos().map((k) => el('button', { clase: 'acceso', onclick: ACCESOS[k].fn }, el('span', { clase: 'ico' }, icono(ACCESOS[k].icono)), ACCESOS[k].nombre)))
  const numeros = numerosElegidos().map((k, i) => { const [valor, detalle, op] = NUMEROS[k][1](n); return kpi(NUMEROS[k][0], valor, detalle, i ? op : Object.assign({}, op, { clase: 'principal' })) })
  const masViejo = filas.map((f) => f.actualizado).sort()[0]
  pintarSeccion('inicio',
    el('button', { clase: 'buscar-falso', onclick: () => abrirBuscador() }, icono('buscar'), 'Buscar productos, clientes, ventas…',
      el('span', { clase: 'fin' }, el('span', { clase: 'btn-ico', estilo: { width: '30px', height: '30px', border: '0', background: 'none' }, onclick: (ev) => { ev.stopPropagation(); escanearYAbrir() } }, icono('escanear')))),
    S.sucursales.length > 1 ? el('div', { clase: 'seg', estilo: { marginBottom: '12px' } },
      el('button', { clase: todas ? 'activo' : '', onclick: () => { guardarLocal('bs.inicioTodas', true); render() } }, 'Todas'),
      el('button', { clase: todas ? '' : 'activo', onclick: () => { guardarLocal('bs.inicioTodas', false); render() } }, nombreSucursal(S.sucursal))) : null,
    el('div', { clase: 'kpis' }, numeros[0]),
    filas.length ? tarjetaTareas(tareas) : null,
    el('div', { clase: 'tarjeta-cab' }, el('h3', { estilo: { margin: '4px 0' } }, 'Tus números'), chico('Elegir', () => hojaNumeros())),
    numeros.length > 1 ? el('div', { clase: 'kpis' }, numeros.slice(1)) : null,
    partes.length ? tarjetaObjetivo(partes, hoy) : null,
    partes.length > 1 ? tablaSucursales(partes) : null,
    el('div', { clase: 'tarjeta-cab' }, el('h3', { estilo: { margin: '4px 0' } }, 'Accesos rápidos'), chico('Editar', () => hojaAccesos())),
    accesos,
    conClaude() ? el('button', { clase: 'btn ancho', estilo: { marginBottom: '12px' }, onclick: () => hojaPreguntar('', preguntasDelDia()) }, icono('claude'), 'Preguntale a Claude') : null,
    filas.length ? el('h3', {}, 'Hoy, hora por hora') : null,
    filas.map((f) => {
      const d = f.datos || {}
      const horas = (d.porHora || []).map((x, h) => ({ h, v: x[0], n: x[1] })).sort((a, b) => ordenHora(a.h) - ordenHora(b.h)).filter((x) => ordenHora(x.h) <= ahora)
      return el('div', { clase: 'tarjeta' },
        el('div', { clase: 'tarjeta-cab' }, el('h2', {}, f.nombre), el('span', { clase: 'sub' }, hace(f.actualizado))),
        horas.length && d.total ? barras(horas, (x) => String(x.h).padStart(2, '0') + ':00 · ' + plata(x.v) + ' · ' + x.n + ' ventas', (x) => (x.h % 3 === 0 ? String(x.h) : '')) : el('div', { clase: 'sub' }, 'Todavía no hay ventas hoy.'),
        (d.top || []).length ? el('div', { estilo: { marginTop: '12px' } }, el('div', { clase: 'sub', estilo: { marginBottom: '6px' } }, 'Lo más vendido hoy'),
          ranking(d.top.map((p) => ({ n: p.descripcion, texto: unidades(p.unidades) + ' u', v: p.unidades })))) : null)
    }),
    !filas.length ? el('div', { clase: 'tarjeta' }, vacio('Todavía no subió datos ninguna caja. En la caja: Configuración → Ver desde el celular.', 'nube')) : null,
    el('p', { clase: 'sub', estilo: { textAlign: 'center', marginTop: '14px' } }, masViejo ? 'Actualizado ' + hace(masViejo) : ''))
  S.reloj = setInterval(() => { if (!document.hidden && S.seccion === 'inicio' && !S.hojas.length) render() }, 60000)
}
