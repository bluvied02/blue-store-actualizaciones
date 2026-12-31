// LA APP Y CLAUDE, UNIDAS
//
//   - Lo que se mandó a la caja desde Claude y desde otros celulares (sale de
//     pos_ordenes: la nube le deja ver al dueño todo, y a los demas lo suyo).
//   - Los links que da Claude: #/productos?suc=..&producto=.., #/clientes y
//     #/recibir abren ese producto, ese cliente o esa boleta.
//   - "Preguntale a Claude": abre Claude con la pregunta escrita.
//   - La pantalla Claude: que hizo, que puede hacer y como se conecta.
//
// El conector es de Blue Store: en la app de un cliente (/paneles/...) no se
// muestra nada de Claude.

const conClaude = () => !ESPACIO && S.rol === 'duenio'

// --- lo mandado desde otros lados ------------------------------------------------

// Consultas y cosas que van solas entre las cajas: no son "algo que mande".
const ORDENES_SIN_MOSTRAR = ['ventas_dia', 'movimientos_producto', 'reporte', 'recepciones_historial', 'recepcion_cruce_ver', 'cuenta_detalle', 'comprobante_ver',
  'cierre_semana_previsualizar', 'cierre_semana_mercadopago', 'cierre_mes_previsualizar',
  'catalogo_sync', 'combos_sync', 'transferencia_entrada', 'pase_pedido', 'tienda_pedido']
// Nunca 'datos' entero: trae fotos y puede traer un PIN.
const COLUMNAS_ORDEN = 'id,sucursal_id,tipo,estado,creado,creado_por,via:datos->>via,origen:datos->>origen,mensaje:resultado->>mensaje,error:resultado->>error'

const esDeClaude = (o) => o.via === 'claude' || (o.tipo === 'recepcion_borrador' && o.origen === 'Claude')

async function ordenesDeLaNube (dias, soloMal) {
  let q = S.sb.from('pos_ordenes').select(COLUMNAS_ORDEN).gte('creado', new Date(Date.now() - dias * 86400000).toISOString())
    .not('tipo', 'in', '(' + ORDENES_SIN_MOSTRAR.join(',') + ')')
  if (soloMal) q = q.eq('estado', 'error')
  const { data, error } = await q.order('creado', { ascending: false }).limit(300)
  if (error) throw error
  return (data || []).filter((o) => o.creado_por !== 'tienda' && !/^sucursal:/.test(o.creado_por || ''))
    .map((o) => Object.assign({}, o, { texto: NOMBRE_ORDEN[o.tipo] || 'Cambio', claude: esDeClaude(o) }))
}

// Lo de Claude que la caja no acepto y todavia no se miro (para el Inicio).
async function noEntroDeClaude () {
  if (!conClaude()) return []
  const c = S.cache.claudeMal
  if (c && Date.now() - c.t < 45000) return c.v
  const visto = leerLocal('bs.claudeVisto', '') || ''
  const v = (await ordenesDeLaNube(3, true)).filter((o) => o.claude && o.creado > visto)
  S.cache.claudeMal = { t: Date.now(), v }
  return v
}
function claudeVisto () {
  guardarLocal('bs.claudeVisto', new Date().toISOString())
  delete S.cache.claudeMal
}

// Las boletas que esperan que el dueño las revise, de todas las sucursales.
async function boletasParaRevisar (forzar) {
  if (S.rol !== 'duenio') return []
  const datos = await leerDatos('recepcion_borradores', forzar).catch(() => ({}))
  return S.sucursales.map((x) => ({ id: x.id, nombre: x.nombre, boletas: (datosDe(datos, x.id) || []).filter((b) => b.estado === 'pendiente') })).filter((x) => x.boletas.length)
}
function abrirBoletas (x) {
  if (x.id !== S.sucursal) cambiarSucursalSinPintar(x.id)
  ir('recibir', x.boletas.length === 1 ? { boleta: x.boletas[0].id } : {})
}

// --- los links que abren algo puntual ----------------------------------------------

function leerRuta (hash) {
  const m = /^#\/(\w+)(?:\?(.*))?$/.exec(hash || '')
  if (!m || !SECCIONES[m[1]]) return null
  const q = new URLSearchParams(m[2] || '')
  return { seccion: m[1], suc: q.get('suc') || '', producto: q.get('producto') || '', cliente: q.get('cliente') || '', boleta: q.get('boleta') || '', venta: q.get('venta') || '', ver: q.get('ver') || '', puntual: !!m[2] }
}

function abrirRuta (hash) {
  const r = leerRuta(hash)
  if (!r) return false
  // El aviso puede llegar por dos caminos a la vez (ver sw.js): vale una sola vez.
  if (r.puntual && S.ultimaRuta && S.ultimaRuta.hash === hash && Date.now() - S.ultimaRuta.t < 3000) return true
  S.ultimaRuta = { hash, t: Date.now() }
  S.esperaBoleta = null
  if (S.cerrarLector) S.cerrarLector()
  while (S.hojas.length) quitarHoja()
  const buscador = document.querySelector('.busqueda-global')
  if (buscador) buscador.remove()
  if (r.suc && !S.sucursales.some((x) => x.id === r.suc)) {
    ir(r.seccion, {}, true)
    toast('Ese link es de una sucursal que no está en tu cuenta.', 'mal', 5)
    return true
  }
  if (r.suc && r.suc !== S.sucursal) cambiarSucursalSinPintar(r.suc)
  ir(r.seccion, r.seccion === 'recibir' && r.boleta ? { boleta: r.boleta } : r.seccion === 'plata' && r.ver ? { ver: r.ver } : {}, true)
  if (S.seccion !== r.seccion) return true
  if (r.seccion === 'ventas' && r.venta) abrirDelLink('ventas', S.sucursal, async (forzar) => { for (const k of ['ventas_hoy', 'ventas_ayer']) { const v = (datosDe(await leerDatos(k, forzar)) || []).find((x) => x.id === r.venta); if (v) return v } }, (v) => hojaVenta(v, S.sucursal), 'Esa venta no está entre las de hoy y ayer. Buscala por el día.')
  if (r.seccion === 'productos' && r.producto) abrirDelLink('productos', S.sucursal, async (forzar) => (await leerCatalogo(S.sucursal, forzar)).find((p) => p.id === r.producto), (p) => hojaProducto(p), 'Ese producto no está en ' + nombreSucursal(S.sucursal) + '. Si es nuevo, esperá un minuto a que lo suba la caja.')
  if (r.seccion === 'clientes' && r.cliente) abrirDelLink('clientes', S.sucursal, async (forzar) => (datosDe(await leerDatos('clientes', forzar)) || []).find((c) => c.id === r.cliente), (c) => hojaCliente(c), 'Ese cliente no está en ' + nombreSucursal(S.sucursal) + '. Si es nuevo, esperá un minuto a que lo suba la caja.')
  return true
}

// Busca en lo guardado y, si no esta, vuelve a leer la nube una vez.
async function abrirDelLink (seccionId, suc, buscar, abrir, noEsta) {
  try {
    const x = (await buscar(false)) || (await buscar(true))
    if (S.seccion !== seccionId || S.sucursal !== suc || S.hojas.length) return
    if (x) abrir(x)
    else toast(noEsta, 'mal', 6)
  } catch (err) { toast(err.message || String(err), 'mal', 5) }
}

// La boleta puede llegar unos segundos despues que su aviso: se la espera.
async function esperarBoleta (id, suc) {
  const turno = S.esperaBoleta = {}
  const sigue = () => S.esperaBoleta === turno && S.seccion === 'recibir' && S.sucursal === suc
  for (const ms of [0, 5000, 10000]) {
    if (ms) await new Promise((ok) => setTimeout(ok, ms))
    if (!sigue()) return
    const lista = datosDe(await leerDatos('recepcion_borradores', true).catch(() => ({})), suc) || []
    if (!sigue()) return
    if (lista.some((b) => b.id === id && b.estado === 'pendiente')) return ir('recibir', { boleta: id }, true)
    if (!ms) toast('Buscando la boleta…', '', 4)
  }
  toast('Esa boleta ya no está para revisar: se cargó o se descartó. Si la mandaste recién, esperá un minuto.', '', 7)
}

// --- preguntarle a Claude --------------------------------------------------------------

// La pregunta va escrita en el link y ademas queda copiada: si el celular abre
// Claude sin escribirla, se pega.
function preguntarAClaude (pregunta) {
  const texto = String(pregunta || '').trim()
  if (!texto) return
  const completo = 'Con el conector ' + S.negocio + ': ' + texto
  try { navigator.clipboard.writeText(completo).catch(() => {}) } catch (e) { /* sin permiso: va en el link */ }
  window.open('https://claude.ai/new?q=' + encodeURIComponent(completo), '_blank', 'noopener')
  toast('También quedó copiada: si Claude no la muestra escrita, pegala.', '', 7)
}

function preguntasParaElegir (sugerencias, alElegir) {
  const otra = el('textarea', { rows: '2', placeholder: 'O escribí tu pregunta…', 'aria-label': 'Tu pregunta' })
  const mandar = (t) => { if (!String(t || '').trim()) { toast('Escribí la pregunta'); otra.focus(); return } if (alElegir) alElegir(); preguntarAClaude(t) }
  return el('div', {},
    el('div', { clase: 'lista' }, sugerencias.map((t) => el('button', { clase: 'item', onclick: () => mandar(t) },
      el('span', { clase: 'ico', estilo: { color: 'var(--acento)' } }, icono('mensaje')), el('div', { clase: 'cuerpo' }, el('b', { estilo: { whiteSpace: 'normal' } }, t)), icono('flecha')))),
    el('label', { clase: 'campo', estilo: { marginTop: '10px' } }, 'Otra pregunta', otra),
    el('button', { clase: 'btn primario ancho', onclick: () => mandar(otra.value) }, icono('mensaje'), 'Preguntar en Claude'))
}
function hojaPreguntar (sobre, sugerencias) {
  abrirHoja({
    titulo: 'Preguntale a Claude',
    cuerpo: el('div', {}, sobre ? el('p', { clase: 'sub' }, sobre) : null, preguntasParaElegir(sugerencias), el('p', { clase: 'sub' }, 'Se abre Claude con la pregunta escrita. Antes de cambiar algo, siempre te lo muestra y espera tu sí.'))
  })
}
const botonClaude = (sobre, sugerencias, clase) => conClaude() ? el('button', { clase: clase || 'btn grande', onclick: () => hojaPreguntar(sobre, sugerencias) }, icono('claude'), 'Preguntale a Claude') : null

const enSucursal = (suc) => ' en ' + nombreSucursal(suc || S.sucursal)
const preguntasDeProducto = (p, suc) => [
  '¿Qué entró y qué salió de "' + p.descripcion + '"' + enSucursal(suc) + ' en los últimos 30 días?',
  '¿Me conviene cambiar el precio de "' + p.descripcion + '"' + enSucursal(suc) + '?',
  '¿Cuánto tendría que pedir de "' + p.descripcion + '"' + enSucursal(suc) + '?'
]
const preguntasDeCliente = (c, suc) => [
  'Mostrame la cuenta de ' + c.nombre + enSucursal(suc) + ': qué debe y desde cuándo.',
  'Escribime un mensaje amable para recordarle la deuda a ' + c.nombre + enSucursal(suc) + '.'
]
const preguntasDePedido = () => [
  '¿Qué me conviene pedir hoy' + enSucursal() + ' y a qué proveedor?',
  'Armame el pedido para el proveedor que pasa mañana' + enSucursal() + '.',
  '¿Qué productos se están por terminar' + enSucursal() + '?'
]
const preguntasDelDia = () => [
  '¿Cómo vienen las ventas de hoy en las sucursales, comparadas con la semana pasada?',
  '¿Qué tendría que resolver hoy en el negocio?',
  '¿Qué productos subieron de costo y todavía no les cambié el precio?',
  'Te paso la foto de una boleta: cruzala con lo que recibieron y mostrame lo que no coincide.'
]

// --- la pantalla Claude --------------------------------------------------------------------

const PUEDE_HACER = [
  ['Mirar', 'ventas, caja, stock, clientes, pagos, reportes, qué entró y salió de cada producto, lo que recibieron y a qué costo, y los avisos'],
  ['Buscar', 'una venta de cualquier día: quién vendió algo, a qué hora y cómo se pagó'],
  ['Personal', 'horas, sueldos y si faltó o sobró plata en las cajas de cada uno (solo mirar)'],
  ['Boletas', 'leer la foto, compararla con lo que recibieron y poner todos los costos juntos; si todavía no llegó, la deja en Recibir'],
  ['Productos', 'crear, cambiar uno o muchos juntos, hacer aumentos, promos y combos'],
  ['Mercadería', 'ajustar stock, cargar conteos y vencimientos y mandar pases a la otra sucursal'],
  ['Pedidos', 'armar el pedido a un proveedor y el texto para mandarlo'],
  ['Cuentas', 'anotar gastos, pagos a proveedores y pagos de clientes (no mueve plata)'],
  ['Clientes', 'cargarlos, pasarte el resumen de cuenta, anotar encargos y armar presupuestos mayoristas'],
  ['Tienda online', 'ver pedidos, ocultar productos y cambiar horarios']
]
const direccionConector = () => 'https://' + S.proyecto + '.supabase.co/functions/v1/claude'

async function secClaude () {
  if (!conClaude()) return pintarSeccion('claude', cabecera('Claude'), el('div', { clase: 'tarjeta' }, vacio('Claude no está disponible en esta app.', 'claude')))
  let lista = null
  try { lista = (await ordenesDeLaNube(30)).filter((o) => o.claude) } catch (err) { if (!esDeRed(err)) throw err; red(false) }
  const boletas = await boletasParaRevisar()
  const ultima = lista && lista[0]
  const conectar = el('details', { clase: 'tarjeta', open: lista && !lista.length },
    el('summary', { estilo: { cursor: 'pointer', fontWeight: '700' } }, 'Cómo conectarlo'),
    el('ol', { estilo: { paddingLeft: '20px', lineHeight: '1.6' } },
      el('li', {}, 'En Claude, entrá a Configuración → Conectores → Agregar conector personalizado.'),
      el('li', {}, 'Pegá esta dirección y tocá Conectar.'),
      el('li', {}, 'Entrá con el mismo mail y contraseña que usás acá.')),
    el('button', { clase: 'btn ancho', onclick: async () => { try { await navigator.clipboard.writeText(direccionConector()); toast('Dirección copiada', 'ok') } catch (e) { toast(direccionConector(), '', 12) } } }, 'Copiar la dirección'),
    el('p', { clase: 'sub' }, 'Si ya estaba conectado y le falta algo nuevo, desconectalo y volvé a conectarlo.'))
  pintarSeccion('claude',
    cabecera('Claude', 'Tu asistente, conectado al negocio'),
    el('div', { clase: 'aviso ' + (ultima ? 'ok' : '') },
      el('b', {}, lista == null ? 'Sin conexión' : ultima ? 'Lo último que mandó fue ' + hace(ultima.creado) : 'Todavía no mandó nada en los últimos 30 días'),
      lista == null ? 'Con internet vas a ver lo que hizo.' : ultima ? 'Está conectado y mandando cosas a la caja.' : 'Si ya lo conectaste y solo le hiciste preguntas, es normal: acá se ve lo que manda a la caja.'),
    boletas.map((x) => alertaBoletas(x)),
    el('div', { clase: 'tarjeta' }, el('h2', {}, 'Preguntale algo'), preguntasParaElegir(preguntasDelDia())),
    lista && lista.length ? [
      el('div', { clase: 'tarjeta-cab' }, el('h3', {}, 'Lo que hizo'), el('button', { clase: 'btn chico', onclick: () => ir('mandado', { filtro: 'claude' }) }, 'Ver todo')),
      el('div', { clase: 'tarjeta sin-relleno' }, el('div', { clase: 'lista' }, lista.slice(0, 6).map((o) => filaDeLaNube(o))))] : null,
    el('div', { clase: 'tarjeta' }, el('h2', {}, 'Qué puede hacer'),
      PUEDE_HACER.map(([t, d]) => el('p', { estilo: { margin: '8px 0' } }, el('b', {}, t + ': '), d + '.')),
      el('p', { clase: 'sub' }, 'Antes de cambiar algo te lo muestra y espera tu sí. Todo queda firmado como Claude en el Historial.')),
    conectar)
}

const alertaBoletas = (x) => el('button', { clase: 'alerta-fila info', estilo: { marginBottom: '12px', width: '100%', textAlign: 'left', color: 'inherit', font: 'inherit' }, onclick: () => abrirBoletas(x) },
  el('span', { clase: 'ico' }, icono('recibir')), el('div', { clase: 'txt' }, el('b', {}, textoBoletas(x)), el('span', { clase: 'sub' }, subBoletas(x))), icono('flecha'))
const textoBoletas = (x) => x.boletas.length === 1 ? 'Una boleta para revisar' : x.boletas.length + ' boletas para revisar'
const subBoletas = (x) => x.nombre + (x.boletas.every((b) => b.coincide) ? ' · ya las recibieron: faltan los costos' : ' · no suman stock hasta que las cargues')

// Una orden que no salio de este celular (de Claude o de otro).
function filaDeLaNube (o) {
  const [texto, clase] = o.estado === 'aplicada' ? ['✓', 'ok'] : o.estado === 'pendiente' ? ['Esperando la caja', 'alerta'] : ['✗ No entró', 'mal']
  const quien = String(o.creado_por || '').split('@')[0]
  const mia = String(o.creado_por || '').toLowerCase() === String(S.email || '').toLowerCase()
  const botones = []
  if (o.claude && o.estado === 'error' && conClaude()) botones.push(el('button', { clase: 'btn chico primario', onclick: () => preguntarAClaude('la caja de ' + nombreSucursal(o.sucursal_id) + ' no aceptó esto: ' + o.texto + '. Dijo: "' + (o.error || 'error') + '" (orden ' + o.id + '). Ayudame a corregirlo y mandarlo de nuevo.') }, 'Corregirlo con Claude'))
  if (o.tipo === 'recepcion_borrador' && o.estado === 'aplicada' && S.rol === 'duenio') botones.push(el('button', { clase: 'btn chico', onclick: () => { if (o.sucursal_id !== S.sucursal) cambiarSucursalSinPintar(o.sucursal_id); ir('recibir', { boleta: o.id }) } }, 'Abrir la boleta'))
  return el('div', { clase: 'item', estilo: { flexWrap: 'wrap' } },
    el('div', { clase: 'cuerpo' },
      el('b', {}, o.texto),
      el('div', { clase: 'sub' }, [(mia ? '' : quien + ' ') + (o.claude ? 'por Claude' : mia ? 'otro celular' : ''), nombreSucursal(o.sucursal_id), fechaHora(o.creado)].map((t) => t.trim()).filter(Boolean).join(' · ')),
      o.error ? el('div', { clase: 'sub rojo', estilo: { whiteSpace: 'normal' } }, o.error) : o.mensaje ? el('div', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, o.mensaje) : null),
    el('div', { clase: 'fin' }, el('span', { clase: 'chip ' + clase }, texto)),
    botones.length ? el('div', { clase: 'fila', estilo: { width: '100%', gap: '8px', marginTop: '6px', flexWrap: 'wrap' } }, botones) : null)
}

if (!ESPACIO) seccion('claude', { nombre: 'Claude', icono: 'claude', grupo: 'control', fn: secClaude })
