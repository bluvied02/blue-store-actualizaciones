'use strict'
// MOVIMIENTOS: la plata que salio, por donde y a quien
//
// Junta lo que salio de las cuentas de Mercado Pago y el efectivo ya retirado
// de las cajas. Lo ve solo el dueño de esas cuentas (la nube no le contesta a
// nadie mas). Nada de aca mueve plata: ya salio, se dice de quien fue.
//
// Las reglas (que boleta coincide, que ya estaba cargado, cuanto efectivo tiene
// que quedar) son las MISMAS del conector de Claude: salidas.mjs y efectivo.mjs
// se publican junto con la app. Aca esta solo la pantalla.

const conPlata = () => !ESPACIO && S.rol === 'duenio' && !!S.cuentasPlata && S.cuentasPlata.length > 0

// Una consulta a la nube con la sesion de este celular.
async function restPlata (ruta, { metodo = 'GET', cuerpo, prefer } = {}) {
  const { data } = await S.sb.auth.getSession()
  if (!data || !data.session) throw new Error('Tu sesión se cerró: entrá de nuevo.')
  const r = await fetch(S.nube.base + '/rest/v1/' + ruta, {
    method: metodo,
    headers: Object.assign({ apikey: S.nube.anon, Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' }, prefer ? { Prefer: prefer } : {}),
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    signal: AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined
  })
  const texto = await r.text()
  if (!r.ok) {
    let m = ''
    try { m = JSON.parse(texto).message } catch (e) { /* sin detalle */ }
    const err = new Error(m || 'La nube respondió ' + r.status)
    err.status = r.status
    throw err
  }
  return texto ? JSON.parse(texto) : null
}

// Al entrar: si este usuario tiene cuentas para mirar. Sin internet, lo de la ultima vez.
async function leerCuentasPlata () {
  if (ESPACIO || S.rol !== 'duenio') return []
  const guardada = leerLocal('bs.cuentasPlata', null)
  try {
    const { data, error } = await S.sb.from('pos_mp_cuentas').select('cuenta,titular,sucursal_id,personales,desde,leido_hasta,revisado,error')
    if (error) throw error
    guardarLocal('bs.cuentasPlata', { de: S.email, cuentas: data || [] })
    return data || []
  } catch (err) {
    return esDeRed(err) && guardada && guardada.de === S.email ? guardada.cuentas : []
  }
}

async function reglasPlata () {
  if (S.reglasPlata) return S.reglasPlata
  const donde = new URL(window.CARPETA_REGLAS || './', document.baseURI).href
  const [salidas, efectivo] = await Promise.all(['salidas.mjs', 'efectivo.mjs'].map((f) => import(donde + f + '?v=' + VERSION_APP)))
  const db = { rest: restPlata }
  const sucursales = async () => S.sucursales.map((s) => ({ sucursal_id: s.id, nombre: s.nombre }))
  const comun = { db, sucursales, texto: (x) => x, CONFIRMADO: {}, REPETIR: {}, PASOS: '' }
  S.reglasPlata = Object.assign({},
    salidas.herramientasSalidas(Object.assign({}, comun, {
      dato: async (suc, clave) => datosDe(await leerDatos(clave, true), suc.sucursal_id),
      mandar: mandarDesdePlata,
      aviso: async () => '',
      CATEGORIAS_GASTO: []
    })),
    efectivo.herramientasEfectivo(comun).h)
  return S.reglasPlata
}

// Las ordenes van directo, sin la cola: el movimiento queda tomado mientras se
// anota, asi que sin conexion no se puede dejar para despues.
async function mandarDesdePlata (suc, ordenes) {
  const filas = ordenes.map((o) => ({ id: uuid(), sucursal_id: suc.sucursal_id, tipo: o.tipo, datos: o.datos }))
  await restPlata('pos_ordenes', { metodo: 'POST', cuerpo: filas, prefer: 'return=minimal' })
  for (const o of filas) {
    S.esperando.set(o.id, Object.assign({ texto: NOMBRE_ORDEN[o.tipo] || o.tipo, creado: new Date().toISOString() }, o))
    S.alTerminar.set(o.id, refrescarSeccion)
  }
  guardarEsperando()
  pintarConexion()
  seguirOrdenes()
  return filas.map((o) => o.id)
}

// Los mensajes de las reglas estan escritos para Claude.
function errorPlata (err) {
  if (esDeRed(err)) return 'Se cortó la conexión. Actualizá la pantalla para ver si quedó anotado.'
  return String(err.message || err).replace(/: volvé a mirar \w+/, ': actualizá la pantalla').replace(/ ?Preguntale al usuario[^.]*\.?/, '').replace(/ ?Si el usuario quiere[^.]*\./, '')
}

// --- lo que falta aclarar (para el Inicio) ------------------------------------------------------

async function plataSinAclarar () {
  if (!conPlata()) return null
  const { data, error } = await S.sb.from('pos_mp_movimientos').select('importe,fecha').eq('devuelta', false).in('estado', ['sin_aclarar', 'anotando']).order('fecha').limit(1000)
  if (error) throw error
  return { cuantas: data.length, total: data.reduce((s, m) => s + Number(m.importe), 0), primera: data.length ? data[0].fecha : null }
}

// --- los datos de la pantalla ------------------------------------------------------------------

const CLASES_PLATA = {
  aclarar: 'Sin aclarar', proveedor: 'Proveedores', gasto: 'Gastos y sueldos', cargado: 'Ya estaban cargados', personal: 'Personal', otra: 'Otras salidas',
  propia: 'Entre tus cuentas y depósitos', entra: 'Entradas'
}
// Lo que cambia de lugar o entra no es plata que se fue.
const NO_ES_SALIDA = ['propia', 'entra']

function filaDeMP (m) {
  const suc = S.sucursales.find((s) => s.nombre === m.sucursal)
  const cuenta = S.cuentasPlata.find((c) => c.cuenta === m.cuenta) || {}
  const clase = { 'sin aclarar': 'aclarar', 'a medio anotar': 'aclarar', 'la caja lo rechazó': 'aclarar', 'ya estaba cargado': 'cargado', personal: 'personal', 'entre cuentas propias': 'propia' }[m.estado] ||
    (/^Pago a /.test(m.anotado_como || '') ? 'proveedor' : 'gasto')
  // Lo que falta aclarar y lo personal van con la sucursal de la cuenta.
  return { por: 'mp', id: m.movimiento, dia: m.cuando.slice(0, 10), cuando: m.cuando, importe: Math.round(m.importe * 100), suc: suc ? suc.id : cuenta.sucursal_id, clase, titulo: (clase !== 'aclarar' && m.anotado_como) || m.a_quien, m }
}
const CLASE_EFECTIVO = { pago: 'proveedor', gasto: 'gasto', personal: 'personal', otra_salida: 'otra', deposito: 'propia', cierre: 'entra', ingreso: 'entra' }
const TITULO_EFECTIVO = { cierre: 'Cierre de caja', deposito: 'Depósito', ingreso: 'Entró efectivo', conteo: 'Conteo', personal: 'Personal', otra_salida: 'Otra salida' }
function filaDeEfectivo (f, suc) {
  const t = TITULO_EFECTIVO[f.que]
  return { por: 'efectivo', id: f.id, dia: f.cuando.slice(0, 10), cuando: f.cuando, importe: Math.round(-f.importe * 100), suc, clase: f.que === 'conteo' ? 'conteo' : CLASE_EFECTIVO[f.que], titulo: t ? t + (f.detalle ? ': ' + f.detalle : '') : f.detalle, que: f.que }
}

async function leerPlata (desde, hasta) {
  const R = await reglasPlata()
  const pend = await plataSinAclarar()
  // Lo que falta aclarar se ve siempre, aunque sea de antes del periodo.
  const primera = pend && pend.primera ? isoLocal(new Date(pend.primera)) : desde
  const [mp, efectivo, saldos, cuentas] = await Promise.all([
    R.plata_que_salio.correr({ desde: primera < desde ? primera : desde, hasta, limite: 5000 }),
    R.efectivo_ver.correr({ desde, hasta, limite: 5000 }),
    R.efectivo_ver.correr({ limite: 5000 }),
    leerCuentasPlata()
  ])
  if (cuentas.length) S.cuentasPlata = cuentas
  const filas = mp.movimientos.map(filaDeMP).concat(efectivo.sucursales.flatMap((s) => s.movimientos.map((f) => filaDeEfectivo(f, s.sucursal_id))))
    .sort((a, b) => b.cuando.localeCompare(a.cuando))
  return { filas, saldos: saldos.sucursales, aviso: saldos.aviso, desde, hasta }
}

const PERIODOS_PLATA = [['7', 'Últimos 7 días'], ['mes', 'Este mes'], ['anterior', 'Mes pasado'], ['otro', 'Otras fechas']]
function fechasPlata (E) {
  const hoy = hoyISO()
  if (E.periodo === '7') return [sumarDias(hoy, -6), hoy]
  if (E.periodo === 'anterior') { const fin = sumarDias(hoy.slice(0, 8) + '01', -1); return [fin.slice(0, 8) + '01', fin] }
  if (E.periodo === 'otro' && E.desde && E.hasta) return [E.desde, E.hasta]
  return [hoy.slice(0, 8) + '01', hoy]
}

// --- la pantalla -------------------------------------------------------------------------------

async function secPlata (params = {}) {
  const E = S.plata = Object.assign({ suc: '', ver: '', periodo: 'mes', clase: '', cuantas: 60 }, S.plata || {}, params.ver ? { ver: params.ver, clase: '', suc: '' } : {})
  if (!S.sucursales.some((s) => s.id === E.suc)) E.suc = ''
  let [desde, hasta] = fechasPlata(E)
  // Sin internet: lo ultimo que se vio, solo para mirar.
  let D
  try {
    D = await leerPlata(desde, hasta)
    DB.set('plata', { de: S.email, t: Date.now(), D })
    red(true)
  } catch (err) {
    const g = esDeRed(err) ? await DB.get('plata') : null
    if (!g || g.de !== S.email) throw esDeRed(err) ? new Error('hace falta internet para ver los movimientos.') : err
    D = g.D
    desde = D.desde; hasta = D.hasta
    red(false, g.t)
    toast('Sin conexión: es lo último que se vio, del ' + fechaCorta(desde) + ' al ' + fechaCorta(hasta) + '.', 'alerta', 5)
  }

  const filtrosSuc = el('div', { clase: 'filtros' })
  const zona = el('div', {})
  const misSuc = S.sucursales.filter((s) => S.cuentasPlata.some((c) => c.sucursal_id === s.id))
  const deSuc = (f) => !E.suc || f.suc === E.suc
  const filtro = (activo, texto, n, fn) => el('button', { clase: 'filtro' + (activo ? ' activo' : ''), onclick: fn }, texto, n == null ? null : el('span', { clase: 'n' }, String(n)))

  const pintar = () => {
    const todas = D.filas.filter(deSuc)
    const pendientes = todas.filter((f) => f.clase === 'aclarar')
    const delPeriodo = todas.filter((f) => f.dia >= desde && f.dia <= hasta)
    const salidas = delPeriodo.filter((f) => f.clase !== 'conteo' && !NO_ES_SALIDA.includes(f.clase))
    const suma = (l) => l.reduce((s, f) => s + f.importe, 0)
    const porClase = Object.keys(CLASES_PLATA).filter((c) => !NO_ES_SALIDA.includes(c)).map((c) => [c, suma(salidas.filter((f) => f.clase === c))]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
    let lista = E.ver === 'aclarar' ? pendientes : E.ver ? delPeriodo.filter((f) => f.por === E.ver) : delPeriodo
    if (E.clase && E.ver !== 'aclarar') lista = lista.filter((f) => f.clase === E.clase)
    // Al ir a lo que falta aclarar queda solo la lista: es lo que hay que resolver.
    const soloLista = E.ver === 'aclarar'
    const elegir = (cambio) => () => { Object.assign(E, { cuantas: 60 }, cambio); pintar(); if (soloLista !== (E.ver === 'aclarar')) window.scrollTo(0, 0) }

    poner(filtrosSuc, misSuc.length > 1 ? [filtro(!E.suc, 'Todas', null, elegir({ suc: '' }))].concat(misSuc.map((s) => filtro(E.suc === s.id, s.nombre, null, elegir({ suc: s.id })))) : null)
    poner(zona,
      soloLista ? null : [pendientes.length ? el('div', { clase: 'alerta-fila alerta', estilo: { marginBottom: '12px' }, onclick: elegir({ ver: 'aclarar', clase: '' }) },
        el('span', { clase: 'ico' }, icono('pasar')), el('div', { clase: 'txt' }, el('b', {}, plural(pendientes.length, 'transferencia sin aclarar', 'transferencias sin aclarar') + ': ' + plata(suma(pendientes))), el('span', { clase: 'sub' }, 'Tocá para decir a quién le pagaste')), icono('flecha')) : null,
      el('div', { clase: 'kpis' },
        kpi('Salió en total', plata(suma(salidas)), plural(salidas.length, 'movimiento', 'movimientos'), { clase: 'principal' }),
        kpi('Por Mercado Pago', plata(suma(salidas.filter((f) => f.por === 'mp'))), estadoCuentas(E.suc)),
        kpi('En efectivo', plata(suma(salidas.filter((f) => f.por === 'efectivo'))), 'de lo ya retirado')),
      porClase.length ? el('div', { clase: 'tarjeta' }, el('div', { clase: 'tarjeta-cab' }, el('h2', {}, 'En qué se fue'), E.clase ? el('button', { clase: 'btn chico liso', onclick: elegir({ clase: '' }) }, 'Ver todo') : null),
        ranking(porClase.map(([c, v]) => ({ n: CLASES_PLATA[c] + (E.clase === c ? ' ✓' : ''), v, texto: plata(v), alTocar: elegir(c === 'aclarar' ? { ver: 'aclarar', clase: '' } : { ver: E.ver === 'aclarar' ? '' : E.ver, clase: E.clase === c ? '' : c }) })))) : null,
      D.saldos.filter((s) => !E.suc || s.sucursal_id === E.suc).map((s) => tarjetaEfectivo(s)),
      D.aviso ? el('p', { clase: 'sub' }, D.aviso) : null],
      el('div', { clase: 'filtros' },
        filtro(E.ver === 'aclarar', 'Sin aclarar', pendientes.length, elegir({ ver: 'aclarar', clase: '' })),
        filtro(!E.ver, 'Todo', null, elegir({ ver: '' })),
        filtro(E.ver === 'mp', 'Mercado Pago', null, elegir({ ver: 'mp' })),
        filtro(E.ver === 'efectivo', 'Efectivo', null, elegir({ ver: 'efectivo' }))),
      E.clase && E.ver !== 'aclarar' ? el('p', { clase: 'sub' }, 'Solo: ' + CLASES_PLATA[E.clase]) : null,
      el('div', { clase: 'tarjeta sin-relleno' }, lista.length
        ? el('div', { clase: 'lista' }, lista.slice(0, E.cuantas).map(itemPlata))
        : vacio(E.ver === 'aclarar' ? 'No queda ninguna transferencia sin aclarar.' : 'No hay movimientos en estas fechas.', E.ver === 'aclarar' ? 'ok' : 'pasar')),
      lista.length > E.cuantas ? el('button', { clase: 'btn ancho', onclick: () => { E.cuantas += 100; pintar() } }, 'Ver más (' + (lista.length - E.cuantas) + ')') : null)
  }
  pintar()

  const periodo = el('select', { 'aria-label': 'Fechas' }, PERIODOS_PLATA.map(([id, t]) => el('option', { valor: id }, t)))
  periodo.value = E.periodo
  periodo.addEventListener('change', () => {
    if (periodo.value === 'otro') { periodo.value = E.periodo; return hojaFechasPlata(E) }
    E.periodo = periodo.value
    render()
  })
  pintarSeccion('plata',
    cabecera('Movimientos', E.periodo === 'otro' ? 'Del ' + fechaCorta(desde) + ' al ' + fechaCorta(hasta) : 'La plata que salió y a quién. Lo ves solo vos.', periodo),
    filtrosSuc, zona)
}

function estadoCuentas (suc) {
  const cs = S.cuentasPlata.filter((c) => !suc || c.sucursal_id === suc)
  const mal = cs.find((c) => c.error)
  if (mal) return 'Problema con la cuenta de ' + mal.titular
  const ahora = Date.now()
  if (cs.every((c) => new Date(c.desde).getTime() > ahora)) return 'se lee desde el ' + fechaCorta(isoLocal(new Date(cs[0].desde)))
  const leida = cs.filter((c) => c.leido_hasta).sort((a, b) => a.leido_hasta.localeCompare(b.leido_hasta))[0]
  const falta = cs.filter((c) => !c.leido_hasta)
  if (falta.length) return 'falta la cuenta de ' + falta.map((c) => c.titular).join(' y ')
  return 'leído hasta ' + fechaHora(leida.leido_hasta)
}

function itemPlata (f) {
  const nombre = nombreSucursal(f.suc)
  const chip = f.clase === 'aclarar' ? ['alerta', f.m.estado === 'sin aclarar' ? (f.m.propuesta && f.m.propuesta.coincide_justo ? 'Coincide una boleta' : 'Sin aclarar') : f.m.estado] : null
  const entra = f.importe < 0
  return el('button', { clase: 'item', onclick: () => (f.clase === 'aclarar' ? hojaAclarar(f) : hojaDetallePlata(f)) },
    el('div', { clase: 'cuerpo' }, el('b', {}, f.titulo || CLASES_PLATA[f.clase]),
      el('div', { clase: 'sub' }, (f.cuando.length > 10 && f.por === 'mp' ? fechaCorta(f.dia) + ' ' + f.cuando.slice(11) : fechaCorta(f.dia)) + ' · ' + (f.por === 'mp' ? 'Mercado Pago' : 'Efectivo') + (S.cuentasPlata.length > 1 ? ' · ' + nombre : '')),
      chip ? el('span', { clase: 'chip ' + chip[0] }, chip[1]) : null),
    el('div', { clase: 'fin' }, el('b', { clase: 'num' + (entra ? ' verde' : '') }, f.clase === 'conteo' ? plata(-f.importe) : (entra ? '+ ' : '') + plata(Math.abs(f.importe)))))
}

function hojaFechasPlata (E) {
  const [d, h] = fechasPlata(E)
  const desde = el('input', { type: 'date', valor: d, max: hoyISO() })
  const hasta = el('input', { type: 'date', valor: h, max: hoyISO() })
  abrirHoja({
    titulo: 'Elegir fechas',
    cuerpo: el('div', { clase: 'dos' }, el('label', { clase: 'campo' }, 'Desde', desde), el('label', { clase: 'campo' }, 'Hasta', hasta)),
    botones: [{ texto: 'Ver', primario: true, alTocar: () => {
      if (!desde.value || !hasta.value || desde.value > hasta.value) return toast('Revisá las fechas', 'mal')
      Object.assign(E, { periodo: 'otro', desde: desde.value, hasta: hasta.value })
      cerrarHoja()
      luegoDeAtras(render)
    } }]
  })
}

function hojaDetallePlata (f) {
  const fila = (a, b) => (b ? el('div', { clase: 'fila' }, el('span', { clase: 'izq sub' }, a), el('span', { clase: 'der', estilo: { whiteSpace: 'normal' } }, b)) : null)
  // Un pago o un gasto se corrige donde se cargo; lo demas se puede sacar de la cuenta.
  const seSaca = f.por === 'efectivo' && !['pago', 'gasto'].includes(f.que)
  const otra = f.clase === 'proveedor' ? ['apagar', 'A pagar'] : f.clase === 'gasto' ? ['gastos', 'Gastos'] : null
  abrirHoja({
    titulo: f.titulo || CLASES_PLATA[f.clase],
    cuerpo: el('div', {},
      el('div', { clase: 'contador' }, el('div', { clase: 'v', estilo: { fontSize: '32px' } }, plata(Math.abs(f.importe)))),
      fila('Cuándo', f.por === 'mp' || f.que === 'cierre' ? fechaCorta(f.dia) + ' ' + f.cuando.slice(11) : fechaCorta(f.dia)),
      fila('Por dónde', f.por === 'mp' ? 'Mercado Pago' : 'Efectivo ya retirado'),
      f.por === 'mp' ? fila('A quién', f.m.a_quien) : null,
      f.por === 'mp' ? fila('Quedó como', f.m.estado) : null,
      fila('Sucursal', f.clase === 'personal' || f.clase === 'propia' ? null : nombreSucursal(f.suc)),
      otra ? el('p', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, 'Si está mal, se corrige en ' + otra[1] + '.') : null),
    botones: [
      otra ? { texto: 'Ir a ' + otra[1], alTocar: () => { cerrarHoja(); luegoDeAtras(() => { if (f.suc !== S.sucursal) cambiarSucursalSinPintar(f.suc); ir(otra[0]) }) } } : null,
      seSaca ? { texto: 'No contar esto', peligro: true, alTocar: () => { cerrarHoja(); luegoDeAtras(() => hojaNoContar(f.suc, f.id, f.titulo)) } } : null
    ].filter(Boolean)
  })
}

// Las reglas dicen 2026-12-30: aca, 'mié 30/12'.
const conDia = (t) => String(t).replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => fechaCorta(d))

// --- decir de quien fue ---------------------------------------------------------------------------

// Lo que se va a hacer (sin mandar nada) y, con el si, se anota.
async function confirmarPlata (herramienta, args, { titulo, si }) {
  let R, previa
  try { R = await reglasPlata(); previa = await R[herramienta].correr(args) } catch (err) { return toast(errorPlata(err), 'mal', 7) }
  const haria = conDia(previa.que_se_va_a_hacer)
  const recordar = previa.se_recuerda ? el('input', { type: 'checkbox', role: 'switch', checked: true }) : null
  const ojo = [previa.ojo_puede_estar_repetido && 'Ya hay un pago igual cargado en estos días. Si es el mismo, volvé y elegí "Ya estaba cargado".', previa.puede_estar_repetido && 'Ya hay algo igual anotado: ' + previa.puede_estar_repetido.join('; ') + '.', previa.ojo, previa.no_cambia_el_saldo].filter(Boolean)
  const queda = previa.queda != null && previa.quedaba != null ? 'En efectivo tenías ' + plata(previa.quedaba * 100) + ' y te quedan ' + plata(previa.queda * 100) + '.' : null
  abrirHoja({
    titulo,
    cuerpo: el('div', {},
      el('p', { estilo: { whiteSpace: 'normal' } }, haria + (/[.!?]$/.test(haria) ? '' : '.')),
      (previa.pagos || []).filter((p) => p.queda_debiendo > 0).map((p) => el('p', { clase: 'sub' }, 'De esa boleta quedan debiendo ' + plata(p.queda_debiendo * 100) + '.')),
      previa.tenia_que_haber != null ? el('div', { clase: 'aviso ' + (previa.diferencia === 0 ? 'ok' : 'alerta') }, el('b', {}, previa.resultado.replace(/:.*/, '')), 'Tenía que haber ' + plata(previa.tenia_que_haber * 100) + ' y contaste ' + plata(previa.contado * 100) + '.' + (previa.diferencia ? ' Antes de guardarlo, fijate si falta cargar algo.' : '')) : null,
      previa.es_el_primero ? el('p', { clase: 'sub' }, previa.es_el_primero) : null,
      queda ? el('p', { clase: 'sub' }, queda) : null,
      ojo.length ? el('div', { clase: 'aviso alerta' }, ojo.join(' ')) : null,
      recordar ? el('label', { clase: 'llave' }, el('span', { clase: 'izq' }, el('b', {}, 'Reconocer esta cuenta la próxima'), el('span', { clase: 'sub' }, 'Apagalo si a veces es una cosa y a veces otra')), recordar) : null),
    botones: [{ texto: si, primario: true, alTocar: async (cerrar, boton) => {
      if (boton.disabled) return
      boton.disabled = true
      try {
        const r = await R[herramienta].correr(Object.assign({}, args, { confirmado: true }, recordar && !recordar.checked ? { recordar: false } : {}))
        cerrarHoja(S.hojas.length)
        toast(r.mandado ? 'Anotado. La caja lo aplica en menos de un minuto.' : 'Listo, quedó anotado.', 'ok', 5)
        luegoDeAtras(render)
      } catch (err) { boton.disabled = false; toast(errorPlata(err), 'mal', 8) }
    } }]
  })
}

function hojaAclarar (f) {
  const m = f.m
  const cuenta = S.cuentasPlata.find((c) => c.cuenta === m.cuenta) || {}
  const p = m.propuesta || {}
  const marcar = (args, titulo) => () => confirmarPlata('plata_aclarar', Object.assign({ movimiento: m.movimiento }, args), { titulo: titulo || '¿Está bien?', si: 'Sí, anotar' })
  const opcion = (ic, texto, sub, fn) => el('button', { clase: 'item', onclick: fn }, el('span', { clase: 'ico', estilo: { color: 'var(--acento)' } }, icono(ic)), el('div', { clase: 'cuerpo' }, el('b', {}, texto), el('div', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, sub)), icono('flecha'))
  const sugerida = p.coincide_justo ? [marcar({ que: 'boletas', pagos: [{ deuda_id: p.boleta.deuda_id }] }), 'Sí, es la boleta ' + (p.boleta.comprobante || 'sin número') + ' de ' + p.proveedor]
    : p.que === 'ya_estaba' ? [marcar({ que: 'ya_estaba' }), 'Es un pago que ya estaba cargado']
      : p.que === 'gasto' ? [marcar({ que: 'gasto', categoria: p.categoria, detalle: p.detalle, a_quien: m.a_quien }), 'Sí, es ' + p.categoria + ': ' + p.detalle]
        : p.que === 'personal' || p.que === 'propia' ? [marcar({ que: p.que, a_quien: m.a_quien }), p.que === 'personal' ? 'Sí, es personal: ' + m.a_quien : 'Sí, es entre mis cuentas'] : null
  abrirHoja({
    titulo: '¿A quién fue?',
    completa: true,
    cuerpo: el('div', {},
      el('div', { clase: 'contador' }, el('div', { clase: 'v', estilo: { fontSize: '34px' } }, plata(f.importe))),
      el('p', { clase: 'sub', estilo: { textAlign: 'center', whiteSpace: 'normal' } }, fechaCorta(f.dia) + ' ' + f.cuando.slice(11) + ' · cuenta de ' + (cuenta.titular || m.cuenta), el('br', {}), m.a_quien, m.descripcion ? [el('br', {}), '“' + m.descripcion + '”'] : null),
      m.rechazo ? el('div', { clase: 'aviso mal' }, el('b', {}, 'La caja no lo pudo anotar'), m.rechazo) : null,
      m.estado === 'a medio anotar' ? el('div', { clase: 'aviso alerta' }, el('b', {}, 'Quedó a medio anotar'), 'Se cortó la conexión. Elegí de nuevo qué fue: si ya se había mandado, no se repite.') : null,
      p.que === 'ya_estaba' ? el('div', { clase: 'aviso info' }, el('b', {}, 'Puede ser un pago que ya cargaste'), p.porque.replace(/\. Preguntale.*/, '.')) : null,
      sugerida ? el('button', { clase: 'btn primario grande ancho', estilo: { marginBottom: '12px', whiteSpace: 'normal' }, onclick: sugerida[0] }, icono('ok'), sugerida[1]) : null,
      el('div', { clase: 'tarjeta sin-relleno' }, el('div', { clase: 'lista' },
        opcion('proveedores', 'Pago a un proveedor', p.proveedor && !p.coincide_justo ? 'Las otras veces fue ' + p.proveedor + ': elegí a qué boleta va' : 'Elegís la boleta, varias o una parte', () => hojaPlataBoletas(f, p.proveedor)),
        opcion('gastos', 'Un gasto o un sueldo', 'Alquiler, luz, flete, un empleado…', () => hojaPlataGasto(f)),
        cuenta.personales ? opcion('clientes', 'Algo personal', 'No lo ve nadie más', () => hojaPlataQuien(f, 'personal')) : null,
        opcion('pasar', 'Entre mis cuentas', 'La plata sigue siendo tuya o del negocio', () => hojaPlataQuien(f, 'propia')),
        opcion('ok', 'Ya estaba cargado', 'Lo habías anotado a mano: no se anota de nuevo', marcar({ que: 'ya_estaba' })))))
  })
}

// De que sucursal es: casi siempre la de la cuenta.
function elegirSucPlata (suc, alCambiar) {
  const zona = el('div', { clase: 'filtros' })
  let elegida = suc
  const pintar = () => poner(zona, S.sucursales.map((s) => el('button', { clase: 'filtro' + (s.id === elegida ? ' activo' : ''), onclick: () => { elegida = s.id; pintar(); if (alCambiar) alCambiar() } }, s.nombre)))
  pintar()
  return { nodo: S.sucursales.length > 1 ? zona : null, valor: () => elegida }
}

async function hojaPlataBoletas (f, proveedor) {
  let deudas
  try { deudas = await leerDatos('deudas', true) } catch (err) { return toast(err.message, 'mal', 6) }
  const zona = el('div', {})
  const pie = el('div', { clase: 'aviso info' })
  let filas = []
  let elegido = proveedor || ''
  const suma = () => filas.reduce((s, x) => s + (x.tilde.checked ? aCentavos(x.input.value) || 0 : 0), 0)
  const contar = () => {
    const falta = f.importe - suma()
    pie.className = 'aviso ' + (falta === 0 ? 'ok' : 'info')
    poner(pie, falta === 0 ? 'Cierra justo con ' + plata(f.importe) + '.' : falta > 0 ? 'Falta repartir ' + plata(falta) + ' de ' + plata(f.importe) + '.' : 'Te pasaste por ' + plata(-falta) + '.')
  }
  const pintar = () => {
    const pend = ((datosDe(deudas, suc.valor()) || {}).pendientes || []).filter((d) => d.saldo > 0)
    const nombres = [...new Set(pend.map((d) => d.proveedor))].sort((a, b) => a.localeCompare(b, 'es'))
    if (!nombres.some((n) => sinTildes(n) === sinTildes(elegido))) elegido = ''
    else elegido = nombres.find((n) => sinTildes(n) === sinTildes(elegido))
    const quien = el('select', {}, el('option', { valor: '' }, 'Elegí el proveedor'), nombres.map((n) => el('option', { valor: n }, n)))
    quien.value = elegido
    quien.addEventListener('change', () => { elegido = quien.value; pintar() })
    const suyas = pend.filter((d) => d.proveedor === elegido).sort((a, b) => String(a.vence).localeCompare(String(b.vence)))
    filas = suyas.map((d) => {
      const tilde = el('input', { type: 'checkbox', 'aria-label': 'Boleta ' + (d.comprobante || 'sin número'), estilo: { width: '22px', height: '22px', flex: 'none' } })
      const input = el('input', { type: 'text', inputmode: 'decimal', 'aria-label': 'Cuánto va a esta boleta', estilo: { width: '120px', textAlign: 'right' }, disabled: true })
      const x = { d, tilde, input }
      const poné = (n) => { input.value = n ? plataExacta(n) : ''; input.disabled = !tilde.checked }
      tilde.addEventListener('change', () => { poné(tilde.checked ? Math.min(d.saldo, Math.max(f.importe - suma(), 0)) : 0); contar() })
      input.addEventListener('input', contar)
      x.fijar = (n) => { tilde.checked = n > 0; poné(n) }
      return x
    })
    const justa = filas.filter((x) => x.d.saldo === f.importe)
    if (justa.length === 1) justa[0].fijar(f.importe)
    poner(zona, el('label', { clase: 'campo' }, 'Proveedor', quien),
      !nombres.length ? el('p', { clase: 'sub' }, 'No hay boletas por pagar en esta sucursal.') : null,
      filas.length ? el('div', { clase: 'tarjeta sin-relleno' }, el('div', { clase: 'lista' }, filas.map((x) => el('div', { clase: 'item' }, x.tilde,
        el('div', { clase: 'cuerpo' }, el('b', {}, x.d.comprobante || 'Sin número'), el('div', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, 'Vence ' + fechaCorta(x.d.vence) + ' · debés ' + plata(x.d.saldo))), x.input)))) : null,
      filas.length > 1 ? el('button', { clase: 'btn chico', estilo: { marginBottom: '10px' }, onclick: () => { let queda = f.importe; for (const x of filas) { const n = Math.min(x.d.saldo, queda); x.fijar(n); queda -= n } contar() } }, 'Repartir desde la más vieja') : null)
    contar()
  }
  const suc = elegirSucPlata(f.suc, () => pintar())
  pintar()
  abrirHoja({
    titulo: 'Pago a un proveedor',
    completa: true,
    cuerpo: el('div', {}, suc.nodo, zona, pie, el('p', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, 'Si la boleta no está, cargala primero en A pagar y volvé: el movimiento te espera acá.')),
    botones: [{ texto: 'Seguir', primario: true, alTocar: () => {
      const van = filas.filter((x) => x.tilde.checked)
      if (!van.length) return toast('Elegí al menos una boleta', 'mal')
      if (van.some((x) => !(aCentavos(x.input.value) > 0) || aCentavos(x.input.value) > x.d.saldo)) return toast('Revisá los importes: no pueden ser más de lo que debés en cada boleta', 'mal', 5)
      if (suma() !== f.importe) return toast('Las boletas tienen que sumar ' + plata(f.importe), 'mal', 5)
      return confirmarPlata('plata_aclarar', { movimiento: f.m.movimiento, que: 'boletas', sucursal: suc.valor(), pagos: van.map((x) => ({ deuda_id: x.d.id, importe: aCentavos(x.input.value) / 100 })) }, { titulo: '¿Está bien?', si: 'Sí, anotar' })
    } }]
  })
}

async function hojaPlataGasto (f) {
  const gastos = await leerDatos('gastos').catch(() => ({}))
  const suc = elegirSucPlata(f.suc)
  // Mercaderia no va aca: es el pago de una boleta.
  const categorias = ((datosDe(gastos, f.suc) || {}).categorias || ['Alquiler', 'Servicios (luz, agua, gas, internet)', 'Sueldos', 'Otros']).filter((c) => c !== 'Mercadería y proveedores')
  const categoria = el('select', {}, el('option', { valor: '' }, 'Elegí'), categorias.map((c) => el('option', { valor: c }, c)))
  const detalle = el('input', { type: 'text', maxlength: '200', placeholder: 'Ej: alquiler de enero' })
  const quien = el('input', { type: 'text', maxlength: '80', placeholder: 'Ej: Inmobiliaria Pérez' })
  abrirHoja({
    titulo: 'Un gasto o un sueldo',
    cuerpo: el('div', {}, suc.nodo,
      el('label', { clase: 'campo' }, 'Qué es', categoria),
      el('label', { clase: 'campo' }, 'Detalle', detalle),
      el('label', { clase: 'campo' }, 'A quién (para reconocerlo la próxima)', quien),
      el('p', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, 'Queda en Gastos. Si es un sueldo o un adelanto que ya cargaste en Personal, volvé y elegí "Ya estaba cargado".')),
    botones: [{ texto: 'Seguir', primario: true, alTocar: () => {
      if (!categoria.value || !detalle.value.trim()) return toast('Elegí qué es y escribí el detalle', 'mal')
      return confirmarPlata('plata_aclarar', { movimiento: f.m.movimiento, que: 'gasto', sucursal: suc.valor(), categoria: categoria.value, detalle: detalle.value.trim(), a_quien: quien.value.trim() || undefined }, { titulo: '¿Está bien?', si: 'Sí, anotar' })
    } }]
  })
}

function hojaPlataQuien (f, que) {
  const quien = el('input', { type: 'text', maxlength: '80', placeholder: que === 'personal' ? 'Ej: la prepaga' : 'Ej: mi cuenta del banco' })
  abrirHoja({
    titulo: que === 'personal' ? 'Algo personal' : 'Entre mis cuentas',
    cuerpo: el('div', {}, el('label', { clase: 'campo' }, 'A quién o qué cuenta (opcional: si lo ponés, la próxima lo reconoce)', quien)),
    botones: [{ texto: 'Seguir', primario: true, alTocar: () => confirmarPlata('plata_aclarar', { movimiento: f.m.movimiento, que, a_quien: quien.value.trim() || undefined }, { titulo: '¿Está bien?', si: 'Sí, anotar' }) }]
  })
}

// --- el efectivo ya retirado -------------------------------------------------------------------------

function tarjetaEfectivo (s) {
  const contado = s.tiene_que_quedar != null
  const mirar = (s.para_mirar || []).map((x) => Object.assign({}, x, { cierre: conDia(x.cierre), que_pasa: conDia(x.que_pasa) }))
  return el('div', { clase: 'tarjeta' },
    el('div', { clase: 'tarjeta-cab' }, el('h2', {}, 'Efectivo de ' + s.sucursal), contado ? el('b', { clase: 'num' + (s.tiene_que_quedar < 0 ? ' rojo' : '') }, plata(s.tiene_que_quedar * 100)) : el('span', { clase: 'chip alerta' }, 'Falta contar')),
    el('p', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, contado
      ? 'Es lo que te tiene que quedar. Último conteo: ' + plata(s.ultimo_conteo.contado * 100) + ' el ' + fechaCorta(s.ultimo_conteo.cuando.slice(0, 10)) + '.'
      : 'Contá todo lo que ya retiraste, con sobres y caja fuerte pero sin el cajón. Desde ahí la cuenta va sola.'),
    el('div', { clase: 'acciones-grandes', estilo: { marginBottom: mirar.length ? '12px' : '0' } },
      el('button', { clase: 'btn' + (contado ? '' : ' primario'), onclick: () => hojaContarEfectivo(s) }, icono('contar'), 'Contar'),
      el('button', { clase: 'btn', onclick: () => hojaAnotarEfectivo(s) }, icono('sumar'), 'Anotar')),
    mirar.length ? el('details', { clase: 'detalles', estilo: { marginBottom: '0' } }, el('summary', {}, plural(mirar.length, 'cierre para revisar', 'cierres para revisar')),
      mirar.map((x) => el('div', { clase: 'fila' }, el('div', { clase: 'izq' }, el('b', {}, x.cierre), el('div', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, x.que_pasa)), accionCierre(s, x)))) : null)
}
function accionCierre (s, x) {
  const boton = (t, fn) => el('button', { clase: 'btn chico', onclick: fn }, t)
  if (/dos veces/.test(x.que_pasa)) return boton('No contar', () => hojaNoContar(s.sucursal_id, x.id, x.cierre, 'La misma plata contada dos veces'))
  if (/^Faltaron/.test(x.que_pasa)) return boton('La tenía yo', () => hojaAnotarEfectivo(s, 'ingreso', 'Lo retiré antes del cierre de ' + x.cierre))
  if (/^En ese turno/.test(x.que_pasa)) return boton('Salió de acá', () => hojaAnotarEfectivo(s, 'otra_salida', 'Cambio para el cajón, ' + x.cierre))
  return null
}

function hojaContarEfectivo (s) {
  const importe = el('input', { type: 'text', inputmode: 'decimal', clase: 'plata-grande', placeholder: '0' })
  abrirHoja({
    titulo: 'Contar el efectivo de ' + s.sucursal,
    cuerpo: el('div', {}, el('label', { clase: 'campo' }, 'Cuánto tenés ahora ($)', importe),
      el('p', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, 'Todo lo que ya se retiró de esta sucursal: lo tuyo, los sobres y la caja fuerte. No cuentes el cajón del turno.')),
    botones: [{ texto: 'Seguir', primario: true, alTocar: () => {
      const n = aCentavos(importe.value)
      if (!Number.isFinite(n) || n < 0) return toast('Escribí cuánto contaste', 'mal')
      return confirmarPlata('efectivo_anotar', { sucursal: s.sucursal_id, que: 'conteo', importe: n / 100 }, { titulo: '¿Guardar este conteo?', si: 'Sí, guardar' })
    } }]
  })
}

function hojaAnotarEfectivo (s, que, texto) {
  const cuenta = S.cuentasPlata.find((c) => c.sucursal_id === s.sucursal_id) || {}
  const tipo = el('select', {}, [['deposito', 'Lo llevé al banco o a Mercado Pago'], cuenta.personales ? ['personal', 'Lo usé para algo personal'] : null, ['otra_salida', 'Otra salida (cambio, retiro de un socio)'], ['ingreso', 'Entró efectivo que no vino de un cierre']].filter(Boolean).map(([v, t]) => el('option', { valor: v }, t)))
  tipo.value = que || 'deposito'
  const importe = el('input', { type: 'text', inputmode: 'decimal', clase: 'plata-grande', placeholder: '0' })
  const detalle = el('input', { type: 'text', maxlength: '200', valor: texto || '', placeholder: 'De qué fue o quién se la llevó' })
  const fecha = el('input', { type: 'date', valor: hoyISO(), max: hoyISO() })
  const irA = (id, t) => el('button', { clase: 'btn chico', onclick: () => { cerrarHoja(); luegoDeAtras(() => { if (s.sucursal_id !== S.sucursal) cambiarSucursalSinPintar(s.sucursal_id); ir(id) }) } }, t)
  abrirHoja({
    titulo: 'Efectivo de ' + s.sucursal,
    cuerpo: el('div', {},
      que ? null : el('div', { clase: 'aviso info' }, el('b', {}, '¿Le pagaste a alguien?'), 'Un proveedor va en A pagar y un gasto en Gastos, con medio efectivo: se resta solo de acá.', el('div', { clase: 'chips', estilo: { marginTop: '8px' } }, irA('apagar', 'A pagar'), irA('gastos', 'Gastos'))),
      el('label', { clase: 'campo' }, 'Qué pasó', tipo),
      el('label', { clase: 'campo' }, 'Cuánto ($)', importe),
      el('label', { clase: 'campo' }, 'Detalle', detalle),
      el('label', { clase: 'campo' }, 'Qué día', fecha)),
    botones: [{ texto: 'Seguir', primario: true, alTocar: () => {
      const n = aCentavos(importe.value)
      if (!Number.isFinite(n) || n <= 0) return toast('Escribí cuánto fue', 'mal')
      if (tipo.value !== 'deposito' && !detalle.value.trim()) return toast('Contá de qué fue', 'mal')
      return confirmarPlata('efectivo_anotar', { sucursal: s.sucursal_id, que: tipo.value, importe: n / 100, detalle: detalle.value.trim(), fecha: fecha.value || hoyISO() }, { titulo: '¿Está bien?', si: 'Sí, anotar' })
    } }]
  })
}

function hojaNoContar (suc, id, que, texto) {
  const motivo = el('input', { type: 'text', maxlength: '200', valor: texto || '', placeholder: 'Ej: estaba anotado dos veces' })
  abrirHoja({
    titulo: 'No contar esto',
    cuerpo: el('div', {}, el('p', { estilo: { whiteSpace: 'normal' } }, que),
      el('p', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, 'Sale de la cuenta del efectivo. El cierre de caja no se toca.'),
      el('label', { clase: 'campo' }, 'Por qué', motivo)),
    botones: [{ texto: 'Seguir', primario: true, alTocar: () => {
      if (!motivo.value.trim()) return toast('Contá por qué', 'mal')
      return confirmarPlata('efectivo_anotar', { sucursal: suc, que: 'descartar', id, detalle: motivo.value.trim() }, { titulo: '¿Está bien?', si: 'Sí, no contarlo' })
    } }]
  })
}

seccion('plata', { nombre: 'Movimientos', icono: 'pasar', grupo: 'negocio', fn: secPlata })
