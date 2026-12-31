'use strict'
// QUE AVISOS LLEGAN A ESTE CELULAR
//
// La eleccion se guarda junto a la suscripcion de este celular
// (pos_suscripciones, datos.preferencias): cada celular tiene la suya y la caja
// la mira antes de mandar. Lo que se apaga igual queda en la pantalla Avisos.
// Los grupos son los mismos de src/main/servicios/avisos-celular.js.

const GRUPOS_AVISOS = [
  ['faltante', 'Faltó o sobró plata en la caja', 'Al cerrar o al controlar a mitad de turno'],
  ['caja', 'Problemas con la caja', 'Cerrada, sin conexión o algo que no entró'],
  ['anulacion', 'Ventas anuladas y devoluciones', 'También cuando piden anular una venta a cuenta'],
  ['descuento', 'Descuentos y precios bajos', 'Descuentos a mano, ventas bajo el costo y canjes de puntos'],
  ['gasto', 'Plata que sale', 'Gastos y retiros grandes, y devoluciones de Mercado Pago'],
  ['stock', 'Pérdidas y ajustes de stock', 'Cuando los hace un empleado'],
  ['personal', 'Empleado que no llegó', 'Según los horarios cargados'],
  ['aclarar', 'Transferencias sin aclarar', 'Una vez por día, a las 21: las que falta decir a quién fueron'],
  ['pago', 'Pagos a proveedores', 'Dos días antes y el día que vence'],
  ['cobro', 'Pagos de clientes a confirmar', 'Cuando una empleada carga el pago de una cuenta corriente'],
  ['pedido', 'Pedidos y mercadería', 'Pedidos armados, los que no llegaron, lo que hay que reponer y lo más vendido que se terminó'],
  ['encargo', 'Pedidos de clientes', 'Los de la tienda online'],
  ['boleta', 'Boletas que mandás por Claude', 'Cuando están listas para revisar'],
  ['turno', 'Cada turno que cierra', 'Cuánto vendió y cómo dejó la caja'],
  ['resumen', 'Resumen de ayer y de la semana', 'Una vez por día y los lunes'],
  ['deuda', 'Clientes que deben hace mucho', 'Una vez por semana']
]
// Al encargado solo le llega lo del local.
const GRUPOS_ENCARGADO = ['caja', 'personal', 'pedido', 'encargo']
const gruposDeAvisos = () => GRUPOS_AVISOS.filter(([id]) => (esEncargado() ? GRUPOS_ENCARGADO.includes(id) : (id !== 'boleta' || conClaude()) && (id !== 'aclarar' || conPlata())))

async function leerPreferencias (sub) {
  const { data, error } = await S.sb.from('pos_suscripciones').select('datos').eq('endpoint', sub.endpoint).maybeSingle()
  if (error) throw error
  return (data && data.datos && data.datos.preferencias) || {}
}
async function guardarSuscripcion (sub, preferencias) {
  const datos = Object.assign({}, sub.toJSON(), { preferencias })
  const { error } = await S.sb.from('pos_suscripciones').upsert({ endpoint: sub.endpoint, datos, email: S.email.toLowerCase() })
  if (error) throw error
}

// Las sucursales cuya caja todavia no sabe respetar la eleccion (version vieja).
async function cajasSinEleccion () {
  if (S.rol !== 'duenio') return []
  const r = await leerResumen().catch(() => [])
  return r.filter((f) => f.datos && f.datos.objetivoMes === undefined).map((f) => f.nombre)
}

function textoPreferencias (p) {
  const apagados = gruposDeAvisos().filter(([id]) => (p.apagados || []).includes(id)).length
  const total = gruposDeAvisos().length
  return (apagados ? 'Te llegan ' + (total - apagados) + ' de ' + total + ' tipos de avisos' : 'Te llegan todos los avisos') +
    (p.silencio ? ' · sin molestar de ' + p.silencio.desde + ' a ' + p.silencio.hasta : '')
}

async function hojaElegirAvisos (sub, alGuardar) {
  let p
  try { p = await leerPreferencias(sub) } catch (err) { return toast(esDeRed(err) ? 'Sin conexión: probá cuando vuelva internet.' : err.message, 'mal', 5) }
  const viejas = await cajasSinEleccion()
  const llaves = {}
  const renglon = (titulo, detalle, input) => el('label', { clase: 'llave' }, el('span', { clase: 'izq' }, el('b', {}, titulo), detalle ? el('span', { clase: 'sub' }, detalle) : null), input)
  const grupos = gruposDeAvisos().map(([id, titulo, detalle]) => {
    llaves[id] = el('input', { type: 'checkbox', role: 'switch', checked: !(p.apagados || []).includes(id) })
    return renglon(titulo, detalle, llaves[id])
  })
  const noMolestar = el('input', { type: 'checkbox', role: 'switch', checked: !!p.silencio })
  const desde = el('input', { type: 'time', valor: (p.silencio || {}).desde || '23:00' })
  const hasta = el('input', { type: 'time', valor: (p.silencio || {}).hasta || '08:00' })
  const urgentes = el('input', { type: 'checkbox', role: 'switch', checked: !p.silencio || p.silencio.urgentes !== false })
  const horario = el('div', {},
    el('div', { clase: 'dos' }, el('label', { clase: 'campo' }, 'Desde', desde), el('label', { clase: 'campo' }, 'Hasta', hasta)),
    renglon(esEncargado() ? 'Avisar igual si hay un problema con la caja' : 'Avisar igual si falta plata o hay un problema con la caja', '', urgentes),
    el('p', { clase: 'sub' }, 'Lo demás te llega junto en un solo aviso cuando termina el horario.'))
  const mostrar = () => { horario.style.display = noMolestar.checked ? '' : 'none' }
  noMolestar.addEventListener('change', mostrar)
  mostrar()
  abrirHoja({
    titulo: 'Elegir avisos',
    completa: true,
    cuerpo: el('div', {},
      viejas.length ? el('div', { clase: 'aviso alerta' }, 'Falta actualizar la caja de ' + viejas.join(' y ') + '. Hasta entonces, esa caja te sigue mandando todos.') : null,
      el('p', { clase: 'sub' }, 'Vale solo para este celular. Lo que apagues no suena, pero igual lo ves en la pantalla Avisos.'),
      el('div', { clase: 'tarjeta' }, grupos),
      el('div', { clase: 'tarjeta' }, renglon('No molestar', 'Un horario en que el celular no suena', noMolestar), horario)),
    botones: [{ texto: 'Guardar', primario: true, alTocar: async (cerrar, boton) => {
      if (noMolestar.checked && (!desde.value || !hasta.value || desde.value === hasta.value)) return toast('Revisá el horario: tiene que empezar y terminar a horas distintas', 'mal')
      const nuevas = {
        // Un grupo que este celular no muestra queda como estaba.
        apagados: (p.apagados || []).filter((id) => !llaves[id]).concat(Object.keys(llaves).filter((id) => !llaves[id].checked)),
        silencio: noMolestar.checked ? { desde: desde.value, hasta: hasta.value, urgentes: urgentes.checked } : null
      }
      boton.disabled = true
      try {
        await guardarSuscripcion(sub, nuevas)
        cerrarHoja()
        toast('Avisos guardados', 'ok')
        if (alGuardar) alGuardar(nuevas)
      } catch (err) { boton.disabled = false; toast(esDeRed(err) ? 'Sin conexión: no se guardó. Probá de nuevo.' : 'No se pudo guardar: ' + err.message, 'mal', 6) }
    } }]
  })
}

// --- cada aviso abre lo suyo --------------------------------------------------------

// Desde la lista de Avisos: la pantalla, con el dia y el ticket si los dice.
function destinoDeAviso (a) {
  if (/^No entró /.test(a.titulo)) return ['mandado', / desde Claude$/.test(a.titulo) ? { filtro: 'claude' } : {}]
  const ticket = (/\b[A-Z]{1,3}\d*-\d{3,}\b/.exec(a.texto || '') || [])[0]
  if (ticket && ['anulacion', 'descuento', 'gasto', 'puntos'].includes(a.tipo)) return ['ventas', { dia: diaDeTrabajo(a.creado), busca: ticket }]
  if (a.tipo === 'pedido' && / te pide mercadería$/.test(a.titulo)) return ['pasar', {}]
  if (a.tipo === 'stock') return [/^Pérdida/.test(a.titulo) ? 'perdidas' : 'historial', {}]
  if (a.tipo === 'cierre') return [/^Control/.test(a.titulo) ? 'caja' : 'cierres', {}]
  if (a.tipo === 'resumen') return [/ cerró: /.test(a.titulo) ? 'cierres' : 'reportes', {}]
  const id = { personal: 'personal', caja: 'caja', gasto: 'caja', pago: 'apagar', pago_cuenta: 'pagosclientes', pedido: 'reponer', reponer: 'reponer', quiebre: 'reponer', recibida: 'recibir', deuda: 'clientes', encargo: 'encargos', boleta: 'recibir', semana: 'reportes', 'bajo-costo': 'reportes', anulacion: 'ventas', descuento: 'ventas' }[a.tipo]
  return id ? [id, {}] : null
}
// El dia de trabajo del local (cambia a la hora de corte, no a la medianoche).
const diaDeTrabajo = (ts) => isoLocal(new Date(new Date(ts).getTime() - (S.horaCorte == null ? 5 : S.horaCorte) * 3600000))

function abrirAviso (a) {
  const d = destinoDeAviso(a)
  if (!d || !SECCIONES[d[0]] || !seccionPermitida(d[0])) return null
  return () => {
    // "La caja de X no se conecta" lo avisa la otra sucursal: se abre la que dice.
    const otra = a.tipo === 'caja' && S.sucursales.find((x) => a.titulo === 'La caja de ' + x.nombre + ' no se conecta')
    const suc = otra ? otra.id : a.sucursal_id
    if (suc !== S.sucursal && S.sucursales.some((x) => x.id === suc)) cambiarSucursalSinPintar(suc)
    if (d[0] === 'ventas') verVentas(d[1])
    else ir(d[0], d[1])
  }
}

// Ventas en un dia y con algo ya buscado.
function verVentas ({ dia, busca } = {}) {
  const hoy = diaDeTrabajo(Date.now())
  S.vent = { dia: !dia || dia === hoy ? 'hoy' : dia === sumarDias(hoy, -1) ? 'ayer' : dia, busca: busca || '', medio: '' }
  ir('ventas')
}
