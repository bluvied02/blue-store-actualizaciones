'use strict'
// LA TIENDA ONLINE DESDE EL CELULAR (solo el dueño)
//
// Lo que ve el cliente es un archivo publico que sube la caja cada 5 minutos
// (servicios/tienda.js). Aca se lee ese mismo archivo, asi que lo que se
// muestra es lo que de verdad esta publicado. Los cambios son ordenes que la
// caja ya entiende desde la 0.89: 'tienda_config' y 'tienda_ocultar'.

// Un producto publicado: [nombre, precio, categoria, foto, hay, id, ...].
// Tabaco no se publica (ley 26.687); el mismo filtro que usa la caja.
const NO_VA_EN_LA_TIENDA = /cigarr|tabac|tabaq|habano|vaper|\bvape/i
const TARDA_LA_TIENDA = 7 * 60000

const linkTienda = (suc) => new URL('tienda.html', location.href.split('#')[0]).href + '#p=' + S.proyecto + '&s=' + encodeURIComponent(suc)

async function leerTienda (suc) {
  const url = 'https://' + S.proyecto + '.supabase.co/storage/v1/object/public/panel/tienda/' + String(suc).replace(/[^\w-]/g, '') + '.json?t=' + Date.now()
  let r
  try { r = await fetch(url, { cache: 'no-store' }) } catch (e) { throw new Error('Sin conexión: la tienda online se ve con internet.') }
  if (r.status === 400 || r.status === 404) return { nunca: true }
  if (!r.ok) throw new Error('La nube no contestó (' + r.status + ').')
  return r.json()
}

// Lo que se cambio recien y la pagina todavia no muestra: se pinta igual, con
// la aclaracion, hasta que la caja vuelva a subir el archivo.
function cambiosDeTienda (suc) {
  const c = (S.tiendaCambios || {})[suc]
  if (!c || Date.now() - c.ts > TARDA_LA_TIENDA) return null
  return c.datos
}
function anotarCambioTienda (suc, datos) {
  S.tiendaCambios = S.tiendaCambios || {}
  S.tiendaCambios[suc] = { ts: Date.now(), datos: Object.assign({}, cambiosDeTienda(suc) || {}, datos) }
}

// Junta lo publicado con lo cambiado recien.
function verTienda (d, cambios) {
  const t = d.tienda || {}
  const c = cambios || {}
  const de = (k, v) => (c[k] !== undefined ? c[k] : v)
  return {
    nunca: !!d.nunca && c.activo === undefined,
    prendida: de('activo', !d.nunca && !d.apagada),
    pedidos: de('pedidos', d.pedidos !== false),
    nombre: de('nombre', t.nombre || ''),
    horario: de('horario', t.horario || ''),
    demora: de('demora', t.demora || 0),
    envioCosto: de('envioCosto', t.envioCosto || 0),
    envioMinimo: de('envioMinimo', t.envioMinimo || 0),
    envioGratis: de('envioGratis', t.envioGratis || 0),
    alias: de('alias', t.alias || ''),
    titular: de('titular', t.titular || ''),
    whatsapp: de('whatsapp', d.whatsapp || ''),
    mensaje: de('mensaje', d.mensaje || '')
  }
}

// Por que un producto no sale en la pagina (null = sale).
function porQueNoSale (p, publicados, ocultos) {
  if (ocultos.has(p.id)) return 'Lo ocultaste de la tienda'
  if (publicados.has(p.id)) return null
  if (p.activo === false) return 'Está dado de baja'
  if (!(p.precio > 0)) return 'No tiene precio'
  if (NO_VA_EN_LA_TIENDA.test((p.rubro || '') + ' ' + (p.descripcion || ''))) return 'Es tabaco: la ley no deja publicarlo'
  if (!(p.stock > 0)) return 'No tiene stock'
  return 'Cambió recién: la página se actualiza en unos minutos'
}

// Los publicados sin foto, primero los que mas se venden.
function sinFotoEnTienda (d) {
  const orden = new Map((d.masVendidos || []).map((id, i) => [id, i]))
  const lugar = (p) => (orden.has(p[5]) ? orden.get(p[5]) : 1e6)
  return (d.productos || []).filter((p) => !p[3]).sort((a, b) => lugar(a) - lugar(b) || String(a[0]).localeCompare(String(b[0]), 'es'))
}

async function secTienda () {
  if (!S.sucursal) return pintarSeccion('tienda', cabecera('Tienda online'), el('div', { clase: 'tarjeta' }, vacio('Todavía no hay sucursales conectadas.', 'tienda')))
  const suc = S.sucursal
  const [d, lista, ocultosD, enc] = await Promise.all([leerTienda(suc), leerCatalogo(suc), leerDatos('tienda_ocultos').catch(() => ({})), leerDatos('encargos').catch(() => ({}))])
  const cambios = cambiosDeTienda(suc)
  const t = verTienda(d, cambios)
  const productos = d.productos || []
  const publicados = new Set(productos.map((p) => p[5]))
  const ocultos = datosDe(ocultosD, suc) || []
  const idsOcultos = new Set(ocultos.map((o) => o.productoId))
  const recien = (S.tiendaOcultos || {})[suc]
  if (recien && Date.now() - recien.ts < TARDA_LA_TIENDA) for (const [id, si] of Object.entries(recien.ids)) { if (si) idsOcultos.add(id); else idsOcultos.delete(id) }
  const faltaFoto = sinFotoEnTienda(d)
  const porId = new Map(lista.map((p) => [p.id, p]))
  const abiertos = ((datosDe(enc, suc) || {}).abiertos || []).filter((x) => x.desdeTienda || /^tnd-/.test(x.id))

  const mandarConfig = async (datos, texto) => {
    anotarCambioTienda(suc, datos)
    await mandarOrden(suc, 'tienda_config', datos, { texto, alTerminar: (r) => { if (r.estado !== 'aplicada' && S.tiendaCambios) delete S.tiendaCambios[suc]; if (S.seccion === 'tienda' && !S.hojas.length) render() } })
    refrescarSeccion()
  }
  const llave = (titulo, detalle, prendida, alCambiar) => {
    const i = el('input', { type: 'checkbox', role: 'switch', checked: prendida })
    i.addEventListener('change', () => { if (alCambiar(i.checked) === false) i.checked = !i.checked })
    return el('label', { clase: 'llave' }, el('span', { clase: 'izq' }, el('b', {}, titulo), el('span', { clase: 'sub' }, detalle)), i)
  }
  const dato = (rotulo, valor) => el('div', { clase: 'fila' }, el('span', { clase: 'tenue' }, rotulo), el('b', { estilo: { textAlign: 'right', overflowWrap: 'anywhere' } }, valor || '—'))

  const partes = [
    cabecera('Tienda online', nombreSucursal(suc)),
    cambios ? el('div', { clase: 'aviso info' }, el('b', {}, 'Cambios en camino'), 'La caja los guarda en alrededor de un minuto y la página los muestra unos 5 minutos después.') : null,
    el('div', { clase: 'tarjeta' },
      llave('Tienda prendida', t.prendida ? 'Los clientes pueden entrar' : 'La página dice que está cerrada', t.prendida, (si) => {
        if (!confirm(si ? '¿Prender la tienda online de ' + nombreSucursal(suc) + '?' : '¿Apagar la tienda online de ' + nombreSucursal(suc) + '? Los clientes no van a poder ver productos ni pedir.')) return false
        mandarConfig({ activo: si }, si ? 'Prender la tienda' : 'Apagar la tienda')
      }),
      t.prendida ? llave('Recibir pedidos', t.pedidos ? 'Entran solos en Encargos' : 'El cliente manda el pedido por WhatsApp', t.pedidos, (si) => { mandarConfig({ pedidos: si }, si ? 'Recibir pedidos por la tienda' : 'Dejar de recibir pedidos por la tienda') }) : null)
  ]
  if (t.nunca) partes.push(el('div', { clase: 'aviso' }, 'Esta caja todavía no publicó la tienda. Prendela acá y en unos minutos aparece la página.'))
  if (t.prendida && productos.length) {
    const link = linkTienda(suc)
    partes.push(
      el('div', { clase: 'acciones-grandes' },
        el('button', { clase: 'btn grande', onclick: () => window.open(link, '_blank') }, icono('tienda'), 'Ver como cliente'),
        el('button', { clase: 'btn grande', onclick: () => compartirTexto(link, 'Link de la tienda copiado') }, icono('subir'), 'Compartir el link')),
      el('div', { clase: 'kpis' },
        kpi('Publicados', String(productos.length), productos.filter((p) => !p[4]).length ? productos.filter((p) => !p[4]).length + ' sin stock' : 'todos con stock', { clase: 'principal' }),
        kpi('Pedidos abiertos', String(abiertos.length), abiertos.length ? 'para preparar o entregar' : 'ninguno', { clase: abiertos.length ? 'alerta' : '', alTocar: () => ir('encargos') }),
        kpi('Sin foto', String(faltaFoto.length), 'de ' + productos.length, { clase: faltaFoto.length ? 'alerta' : '', alTocar: faltaFoto.length ? () => hojaFotosEnSerie(faltaFoto.map((p) => porId.get(p[5])).filter(Boolean), suc) : null }),
        kpi('Ocultos', String(idsOcultos.size), 'no salen aunque haya')))
  }
  partes.push(el('div', { clase: 'tarjeta' },
    el('div', { clase: 'tarjeta-cab' }, el('h2', {}, 'Lo que ve el cliente'), el('button', { clase: 'btn chico', onclick: () => hojaTiendaDatos(t, d, mandarConfig) }, icono('editar'), 'Cambiar')),
    d.apagada || d.nunca ? el('p', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, 'Con la tienda apagada no se ven los datos que ya estaban cargados. Prendela para verlos y cambiarlos.') : [
      dato('Nombre', t.nombre || d.negocio),
      dato('Horario', t.horario || 'sin cargar'),
      dato('Demora', t.demora ? t.demora + ' minutos' : 'no se muestra'),
      dato('Envío', t.envioCosto ? plata(t.envioCosto) : 'a cargo del delivery'),
      dato('Compra mínima', t.envioMinimo ? plata(t.envioMinimo) : 'sin mínimo'),
      dato('Envío gratis desde', t.envioGratis ? plata(t.envioGratis) : 'nunca'),
      dato('Alias', t.alias ? t.alias + (t.titular ? ' · ' + t.titular : '') : 'sin cargar'),
      dato('WhatsApp', t.whatsapp || 'sin cargar'),
      dato('Cartel de arriba', t.mensaje || 'ninguno')]))

  // Buscar un producto: si sale, y si no, por que.
  const busca = el('input', { type: 'search', placeholder: '¿Sale este producto? Nombre o código…', valor: S.tiendaBusca || '', enterkeyhint: 'search' })
  const zona = el('div', { clase: 'lista' })
  const cambiarOculto = (p, ocultar) => {
    S.tiendaOcultos = S.tiendaOcultos || {}
    const x = S.tiendaOcultos[suc] && Date.now() - S.tiendaOcultos[suc].ts < TARDA_LA_TIENDA ? S.tiendaOcultos[suc] : { ids: {} }
    x.ts = Date.now(); x.ids[p.id] = ocultar
    S.tiendaOcultos[suc] = x
    if (ocultar) idsOcultos.add(p.id); else idsOcultos.delete(p.id)
    pintar()
    mandarOrden(suc, 'tienda_ocultar', { productoIds: [p.id], ocultar }, { texto: (ocultar ? 'Ocultar de la tienda: ' : 'Volver a mostrar en la tienda: ') + p.descripcion, alTerminar: (r) => { if (r.estado !== 'aplicada') { delete x.ids[p.id]; if (S.seccion === 'tienda') refrescarSeccion() } } })
  }
  const fila = (p) => {
    const razon = porQueNoSale(p, publicados, idsOcultos)
    return el('div', { clase: 'item' },
      el('div', { clase: 'cuerpo', onclick: () => hojaProducto(p, suc) }, el('b', {}, p.descripcion),
        el('div', { clase: 'sub ' + (razon ? 'ambar' : 'verde'), estilo: { whiteSpace: 'normal' } }, razon ? 'No sale: ' + razon.charAt(0).toLowerCase() + razon.slice(1) : 'Sale en la página' + (p.foto ? '' : ' · sin foto'))),
      el('div', { clase: 'fin' }, idsOcultos.has(p.id) ? el('button', { clase: 'btn chico', onclick: () => cambiarOculto(p, false) }, 'Mostrar') : publicados.has(p.id) ? el('button', { clase: 'btn chico', onclick: () => cambiarOculto(p, true) }, 'Ocultar') : null))
  }
  const pintar = () => {
    const q = busca.value.trim()
    S.tiendaBusca = q
    const filas = q ? lista.filter((p) => coincide(p.descripcion + ' ' + (p.codigos || []).join(' '), q)).sort((a, b) => (b.vendido30 || 0) - (a.vendido30 || 0)).slice(0, 30)
      : [...idsOcultos].map((id) => porId.get(id)).filter(Boolean)
    titulo.textContent = q ? 'Resultados' : 'Ocultos a mano'
    poner(zona, filas.length ? filas.map(fila) : vacio(q ? 'No hay ningún producto con ese nombre.' : 'No ocultaste ninguno. Buscá un producto para sacarlo de la página.', 'buscar'))
  }
  const titulo = el('h3', {}, '')
  busca.addEventListener('input', pintar)
  pintar()
  if (t.prendida) partes.push(el('h3', {}, 'Productos de la tienda'), el('div', { clase: 'buscador' }, icono('buscar'), busca, botonVoz(busca)), titulo, el('div', { clase: 'tarjeta sin-relleno' }, zona))
  pintarSeccion('tienda', partes)
}

function hojaTiendaDatos (t, d, mandar) {
  if (d.apagada || d.nunca) return toast('Primero prendé la tienda', 'mal')
  const texto = (valor, max, extra) => el('input', Object.assign({ type: 'text', valor: valor || '', maxlength: String(max) }, extra || {}))
  const dinero = (c) => el('input', { type: 'text', inputmode: 'decimal', valor: c ? plataExacta(c) : '', placeholder: '0' })
  const f = {
    nombre: texto(t.nombre, 40, { placeholder: d.negocio || '' }), horario: texto(t.horario, 80, { placeholder: 'Ej: Todos los días de 8 a 2' }),
    demora: el('input', { type: 'text', inputmode: 'numeric', valor: t.demora || '', placeholder: 'Minutos' }),
    envioCosto: dinero(t.envioCosto), envioMinimo: dinero(t.envioMinimo), envioGratis: dinero(t.envioGratis),
    alias: texto(t.alias, 40, { autocapitalize: 'none' }), titular: texto(t.titular, 60), whatsapp: el('input', { type: 'tel', valor: t.whatsapp || '', placeholder: 'Con característica' }),
    mensaje: el('textarea', { rows: '2', maxlength: '200', valor: t.mensaje || '', placeholder: 'Ej: Envíos sin cargo a 10 cuadras' })
  }
  const campo = (rotulo, x, ayuda) => el('label', { clase: 'campo' }, rotulo, x, ayuda ? el('span', { clase: 'ayuda' }, ayuda) : null)
  abrirHoja({
    titulo: 'Lo que ve el cliente',
    completa: true,
    cuerpo: el('div', {},
      campo('Nombre de la tienda', f.nombre), campo('Horario', f.horario), campo('Cartel de arriba', f.mensaje),
      el('div', { clase: 'dos' }, campo('Demora del envío', f.demora, 'En minutos. Vacío: no se muestra'), campo('Costo del envío ($)', f.envioCosto, 'Vacío: a cargo del delivery')),
      el('div', { clase: 'dos' }, campo('Compra mínima ($)', f.envioMinimo), campo('Envío gratis desde ($)', f.envioGratis)),
      el('div', { clase: 'dos' }, campo('Alias para transferir', f.alias), campo('A nombre de', f.titular)),
      campo('WhatsApp', f.whatsapp)),
    botones: [{ texto: 'Guardar', primario: true, alTocar: () => {
      const r = cambiosDelFormulario(t, Object.fromEntries(Object.entries(f).map(([k, x]) => [k, x.value])))
      if (r.error) return toast(r.error, 'mal')
      if (!Object.keys(r.cambios).length) return cerrarHoja()
      // El alias es a donde va la plata de los clientes: se mira dos veces.
      if (r.cambios.alias !== undefined && !confirm(r.cambios.alias ? 'Los clientes van a transferir a:\n\n' + r.cambios.alias + (r.cambios.titular || t.titular ? '\n' + (r.cambios.titular || t.titular) : '') + '\n\n¿Está bien?' : '¿Sacar el alias? Los clientes no van a ver a dónde transferir.')) return
      cerrarHoja()
      mandar(r.cambios, 'Datos de la tienda online')
    } }]
  })
}

// Solo lo que cambio, ya en las unidades de la caja (centavos, minutos).
function cambiosDelFormulario (t, v) {
  const cambios = {}
  const poner1 = (k, nuevo) => { if (nuevo !== (t[k] || (typeof nuevo === 'number' ? 0 : ''))) cambios[k] = nuevo }
  for (const k of ['nombre', 'horario', 'titular', 'mensaje']) poner1(k, String(v[k] || '').trim())
  poner1('alias', String(v.alias || '').replace(/\s+/g, ''))
  const tel = String(v.whatsapp || '').replace(/\D/g, '')
  if (tel && (tel.length < 10 || tel.length > 15)) return { error: 'El WhatsApp va con la característica' }
  poner1('whatsapp', tel)
  const demora = String(v.demora || '').trim() ? Number(v.demora) : 0
  if (!Number.isInteger(demora) || demora < 0 || demora > 600) return { error: 'La demora va en minutos (hasta 600)' }
  poner1('demora', demora)
  for (const k of ['envioCosto', 'envioMinimo', 'envioGratis']) {
    const n = String(v[k] || '').trim() ? aCentavos(v[k]) : 0
    if (!Number.isFinite(n) || n < 0) return { error: 'Revisá los importes del envío' }
    poner1(k, n)
  }
  return { cambios }
}

seccion('tienda', { nombre: 'Tienda online', icono: 'tienda', grupo: 'negocio', fn: secTienda })
