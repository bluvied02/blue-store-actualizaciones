'use strict'
// COSAS QUE USAN VARIAS PANTALLAS
//
//   - Dictar en vez de escribir (el micrófono de los buscadores).
//   - Bajar o compartir listas en Excel o PDF.
//   - Sacar fotos de productos una atrás de otra.
//   - La foto del comprobante de un gasto o de un pago.
//   - El menú "Más": por temas y con buscador.
//   - Este celular en la lista de celulares conectados de la cuenta.

// --- DICTAR ------------------------------------------------------------------------

const Dictado = window.SpeechRecognition || window.webkitSpeechRecognition

// El botón del micrófono al lado de un buscador (null si el celular no puede).
function botonVoz (input) {
  if (!Dictado || leerLocal('bs.sinVoz', false)) return null
  let r = null
  const boton = el('button', { clase: 'btn-ico voz', type: 'button', 'aria-label': 'Dictar', title: 'Dictar' }, icono('microfono'))
  const parar = () => { boton.classList.remove('escuchando'); r = null }
  boton.addEventListener('click', () => {
    if (r) { r.stop(); return }
    r = new Dictado()
    r.lang = 'es-AR'
    r.interimResults = false
    r.maxAlternatives = 1
    r.onresult = (ev) => {
      const t = textoDictado(ev.results[0][0].transcript)
      if (!t) return
      input.value = t
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    r.onerror = (ev) => {
      if (ev.error === 'service-not-allowed' || ev.error === 'language-not-supported') {
        // En algunos iPhone la app instalada no puede: no se ofrece más.
        guardarLocal('bs.sinVoz', true)
        boton.remove()
        toast('Este celular no deja dictar acá. Usá el micrófono del teclado.', 'mal', 6)
      } else if (ev.error === 'not-allowed') toast('Falta el permiso del micrófono para esta app.', 'mal', 6)
      else if (ev.error === 'no-speech') toast('No se escuchó nada. Probá de nuevo.')
      else if (ev.error === 'network') toast('Para dictar hace falta internet.', 'mal')
    }
    r.onend = parar
    try { r.start(); boton.classList.add('escuchando'); vibrar(20) } catch (e) { parar() }
  })
  return boton
}
// "Coca cola 2 litros." -> "Coca cola 2 litros"; un código dictado va sin espacios.
function textoDictado (t) {
  const limpio = String(t || '').trim().replace(/[.,;:!?¿¡]+$/g, '')
  return /^[\d\s]{8,}$/.test(limpio) ? limpio.replace(/\s/g, '') : limpio
}

// --- COMPARTIR Y BAJAR ----------------------------------------------------------------

async function compartirTexto (texto, avisoCopiado) {
  if (navigator.share) {
    try { await navigator.share({ url: /^https?:/.test(texto) ? texto : undefined, text: /^https?:/.test(texto) ? undefined : texto }); return } catch (e) { if (e && e.name === 'AbortError') return }
  }
  try { await navigator.clipboard.writeText(texto); toast(avisoCopiado || 'Copiado', 'ok') } catch (e) { prompt('Copialo:', texto) }
}

// Una planilla de Excel (.xlsx) sin librerías: un .zip con cuatro archivos de
// texto. columnas: [{ t, tipo: 'texto'|'plata'|'numero', ancho }]; la plata va
// en centavos y sale en pesos, como número (se puede sumar en Excel).
function armarExcel (hoja, columnas, filas) {
  const xml = (s) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const letra = (i) => { let s = ''; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s }
  const celda = (v, c, f, estilo) => {
    const ref = letra(c) + (f + 1)
    const tipo = estilo ? 'texto' : columnas[c].tipo
    if (v == null || v === '') return ''
    if (tipo === 'plata') return '<c r="' + ref + '" s="2"><v>' + (Number(v) || 0) / 100 + '</v></c>'
    if (tipo === 'numero') return '<c r="' + ref + '"><v>' + (Number(v) || 0) + '</v></c>'
    return '<c r="' + ref + '" t="inlineStr"' + (estilo ? ' s="' + estilo + '"' : '') + '><is><t xml:space="preserve">' + xml(v) + '</t></is></c>'
  }
  const renglon = (vals, f, estilo) => '<row r="' + (f + 1) + '">' + vals.map((v, c) => celda(v, c, f, estilo)).join('') + '</row>'
  const cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const ultima = letra(columnas.length - 1) + (filas.length + 1)
  return armarZip([
    ['[Content_Types].xml', cab + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', cab + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + '/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', cab + '<workbook xmlns="' + M + '" xmlns:r="' + R + '"><sheets><sheet name="' + xml(String(hoja).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Hoja') + '" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', cab + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + R + '/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="' + R + '/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', cab + '<styleSheet xmlns="' + M + '"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;\\ #,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/><xf xfId="0" numFmtId="164" applyNumberFormat="1"/></cellXfs></styleSheet>'],
    ['xl/worksheets/sheet1.xml', cab + '<worksheet xmlns="' + M + '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>' + columnas.map((c, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (c.ancho || (c.tipo && c.tipo !== 'texto' ? 15 : 24)) + '" customWidth="1"/>').join('') + '</cols><sheetData>' + renglon(columnas.map((c) => c.t), 0, 1) + filas.map((f, i) => renglon(f, i + 1)).join('') + '</sheetData><autoFilter ref="A1:' + ultima + '"/></worksheet>']
  ])
}

const TABLA_CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
function crc32 (b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLA_CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
// Un .zip sin comprimir (alcanza para planillas).
function armarZip (archivos) {
  const enc = new TextEncoder()
  const partes = []
  const indice = []
  let lugar = 0
  const n2 = (n) => [n & 255, (n >>> 8) & 255]
  const n4 = (n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]
  for (const [nombre, texto] of archivos) {
    const nom = enc.encode(nombre)
    const datos = enc.encode(texto)
    const medio = [].concat(n2(20), n2(0x0800), n2(0), n2(0), n2(0x21), n4(crc32(datos)), n4(datos.length), n4(datos.length), n2(nom.length), n2(0))
    const cabeza = new Uint8Array([0x50, 0x4b, 3, 4].concat(medio))
    partes.push(cabeza, nom, datos)
    indice.push(new Uint8Array([0x50, 0x4b, 1, 2].concat(n2(20), medio, n2(0), n2(0), n2(0), n4(0), n4(lugar))), nom)
    lugar += cabeza.length + nom.length + datos.length
  }
  const largo = indice.reduce((s, x) => s + x.length, 0)
  const fin = new Uint8Array([0x50, 0x4b, 5, 6].concat(n2(0), n2(0), n2(archivos.length), n2(archivos.length), n4(largo), n4(lugar), n2(0)))
  return new Blob(partes.concat(indice, [fin]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

async function armarPdfLista (l) {
  for (const s of SCRIPTS_PDF) await cargarScriptMay(s)
  const { jsPDF } = window.jspdf
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: l.columnas.length > 6 ? 'landscape' : 'portrait' })
  const texto = (t) => String(t == null ? '' : t).replace(/−/g, '-').replace(/[^\x20-\x7e\xa0-\xff\n]/g, '')
  const ver = (v, c) => (v == null || v === '' ? '' : texto(c.tipo === 'plata' ? '$ ' + plataExacta(v) : c.tipo === 'numero' ? Number(v).toLocaleString('es-AR') : v))
  doc.setFont('helvetica', 'bold').setFontSize(14).text(texto(l.titulo), 14, 15)
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(100).text(texto(S.negocio + ' · ' + l.sub + ' · ' + fechaHora(new Date().toISOString())), 14, 21)
  const estilos = {}
  l.columnas.forEach((c, i) => { if (c.tipo && c.tipo !== 'texto') estilos[i] = { halign: 'right' } })
  doc.autoTable({
    startY: 26,
    margin: { left: 14, right: 14 },
    head: [l.columnas.map((c) => texto(c.t))],
    body: l.filas.map((f) => f.map((v, i) => ver(v, l.columnas[i]))),
    foot: l.total ? [l.total.map((v, i) => ver(v, i && typeof v === 'number' ? l.columnas[i] : {}))] : undefined,
    showFoot: 'lastPage',
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 1.5, overflow: 'linebreak' },
    headStyles: { fillColor: [31, 94, 168], textColor: 255 },
    footStyles: { fillColor: [235, 240, 247], textColor: 20 },
    columnStyles: estilos,
    didParseCell: (h) => { if (h.section !== 'body' && estilos[h.column.index]) h.cell.styles.halign = 'right' }
  })
  return doc.output('blob')
}

// l: { titulo, sub, columnas, filas, total }. Se arma al tocar, no antes.
function hojaBajar (armar) {
  const l = armar()
  if (!l.filas.length) return toast('No hay nada para bajar con estos filtros.')
  const zona = el('div', {})
  const nombre = sinTildes(l.titulo + ' ' + l.sub).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) + '-' + hoyISO()
  const listo = (blob, ext) => {
    const archivo = new File([blob], nombre + ext, { type: blob.type })
    const puede = navigator.canShare && navigator.canShare({ files: [archivo] })
    poner(zona, el('div', { clase: 'aviso ok' }, el('b', {}, 'Listo'), nombre + ext),
      el('div', { clase: 'acciones-grandes' },
        puede ? el('button', { clase: 'btn primario grande', onclick: () => navigator.share({ files: [archivo], title: l.titulo }).catch((e) => { if (!e || e.name !== 'AbortError') descargarPdf(blob, nombre + ext) }) }, icono('subir'), 'Compartir') : null,
        el('button', { clase: 'btn grande', onclick: () => descargarPdf(blob, nombre + ext) }, icono('bajar'), 'Descargar')))
  }
  poner(zona,
    el('div', { clase: 'acciones-grandes' },
      el('button', { clase: 'btn grande', onclick: () => listo(armarExcel(l.titulo, l.columnas, l.filas), '.xlsx') }, icono('contar'), 'Excel'),
      el('button', { clase: 'btn grande', onclick: async () => {
        poner(zona, el('p', { clase: 'sub' }, 'Armando el PDF…'))
        try { listo(await armarPdfLista(l), '.pdf') } catch (err) { poner(zona, el('div', { clase: 'aviso mal' }, err.message)) }
      } }, icono('pedidos'), 'PDF')))
  abrirHoja({ titulo: 'Bajar ' + l.titulo.toLowerCase(), cuerpo: el('div', {}, el('p', { clase: 'sub' }, l.sub + ' · ' + l.filas.length + (l.filas.length === 1 ? ' renglón' : ' renglones')), zona) })
}
const botonBajar = (armar) => el('button', { clase: 'btn chico', onclick: () => hojaBajar(armar) }, icono('bajar'), 'Excel o PDF')

const deStock = (m) => Math.round((m || 0)) / 1000

// --- FOTOS EN SERIE -----------------------------------------------------------------------

const sinFotoDe = (lista) => lista.filter((p) => p.activo !== false && !p.foto).sort((a, b) => (b.vendido30 || 0) - (a.vendido30 || 0) || a.descripcion.localeCompare(b.descripcion, 'es'))

async function secFotos () {
  if (!S.sucursal) return pintarSeccion('fotos', cabecera('Fotos de productos'), el('div', { clase: 'tarjeta' }, vacio('Todavía no hay sucursales conectadas.', 'foto')))
  const suc = S.sucursal
  const lista = await leerCatalogo(suc)
  const activos = lista.filter((p) => p.activo !== false)
  const faltan = sinFotoDe(lista)
  const conStock = faltan.filter((p) => p.stock > 0)
  const E = S.fotos = S.fotos || { familia: '' }
  const familias = [...new Set(faltan.map((p) => p.familia || p.rubro || 'Sin familia'))].sort((a, b) => a.localeCompare(b, 'es'))
  if (!familias.includes(E.familia)) E.familia = ''
  const elegir = el('select', { onchange: (ev) => { E.familia = ev.target.value; render() } }, el('option', { valor: '' }, 'Todas las familias'), familias.map((f) => el('option', { valor: f }, f)))
  elegir.value = E.familia
  const deFamilia = (l) => l.filter((p) => !E.familia || (p.familia || p.rubro || 'Sin familia') === E.familia)
  const mostrar = deFamilia(conStock)
  pintarSeccion('fotos',
    cabecera('Fotos de productos', nombreSucursal(suc)),
    el('div', { clase: 'kpis' },
      kpi('Con foto', String(activos.length - faltan.length), 'de ' + activos.length, { clase: 'principal' }),
      kpi('Les falta', String(conStock.length), 'con stock')),
    el('div', { clase: 'acciones-grandes' },
      el('button', { clase: 'btn primario grande', disabled: !mostrar.length, onclick: () => hojaFotosEnSerie(mostrar, suc) }, icono('foto'), 'Una atrás de otra'),
      el('button', { clase: 'btn grande', onclick: () => fotosEscaneando(suc) }, icono('escanear'), 'Escanear y sacar')),
    el('label', { clase: 'campo' }, elegir),
    el('h3', {}, 'Los más vendidos sin foto'),
    el('div', { clase: 'tarjeta sin-relleno' }, el('div', { clase: 'lista' }, mostrar.length ? mostrar.slice(0, 60).map((p) => itemProducto(p, () => hojaFotosEnSerie([p], suc))) : vacio('Todos los que tienen stock ya tienen foto.', 'ok'))))
}

// Muestra un producto, se le saca la foto, se guarda y pasa al siguiente.
function hojaFotosEnSerie (productos, suc) {
  if (!productos.length) return toast('No falta ninguna foto.')
  let i = 0
  let hechas = 0
  let foto = null
  const zona = el('div', {})
  const entrada = el('input', { type: 'file', accept: 'image/*', capture: 'environment', estilo: { display: 'none' } })
  entrada.addEventListener('change', async () => {
    const archivo = entrada.files && entrada.files[0]
    entrada.value = ''
    if (!archivo) return
    try { foto = await achicarFoto(archivo) } catch (err) { return toast(err.message, 'mal') }
    pintar()
  })
  const pasar = () => { foto = null; i++; pintar() }
  const guardar = () => {
    const p = productos[i]
    const url = foto
    mandarOrden(suc, 'producto_foto', { productoId: p.id, imagen: url.split(',')[1] }, { texto: 'Foto de ' + p.descripcion, callado: true })
    marcarPendiente(suc, p.id, { foto: url })
    hechas++
    pasar()
  }
  const pintar = () => {
    const p = productos[i]
    if (!p) return poner(zona, vacio(hechas ? hechas + (hechas === 1 ? ' foto mandada' : ' fotos mandadas') + ' a la caja.' : 'No quedan más.', 'ok', el('button', { clase: 'btn primario', onclick: () => cerrarHoja() }, 'Listo')))
    poner(zona,
      productos.length > 1 ? el('div', { clase: 'sub' }, (i + 1) + ' de ' + productos.length + (hechas ? ' · ' + hechas + ' hechas' : '')) : null,
      el('h2', { estilo: { margin: '6px 0 2px' } }, p.descripcion),
      el('div', { clase: 'sub' }, ((p.codigos || [])[0] || 'sin código') + ' · ' + plata(p.precio)),
      foto ? el('img', { clase: 'foto-producto', src: foto, alt: p.descripcion }) : el('div', { clase: 'hueco-foto' }, icono('foto')),
      foto ? el('div', { clase: 'acciones-grandes' },
        el('button', { clase: 'btn grande', onclick: () => entrada.click() }, 'Sacar otra'),
        el('button', { clase: 'btn primario grande', onclick: guardar }, icono('ok'), i + 1 < productos.length ? 'Guardar y seguir' : 'Guardar'))
        : el('div', { clase: 'acciones-grandes' },
          productos.length > 1 ? el('button', { clase: 'btn grande', onclick: pasar }, 'Saltear') : null,
          el('button', { clase: 'btn primario grande', onclick: () => entrada.click() }, icono('foto'), 'Sacar la foto')))
  }
  pintar()
  abrirHoja({ titulo: 'Fotos de productos', completa: true, cuerpo: el('div', {}, entrada, zona), alCerrar: () => { if (hechas) { toast(hechas + (hechas === 1 ? ' foto en camino' : ' fotos en camino') + ' a la caja', 'ok'); refrescarSeccion() } } })
}

async function fotosEscaneando (suc) {
  const c = await leerCodigo({ titulo: 'Producto para la foto' })
  if (!c) return
  const r = await buscarCodigo(c, suc).catch(() => ({}))
  if (!r.producto) return hojaNoEncontrado(c, r.enOtra)
  hojaFotosEnSerie([r.producto], suc)
}

// --- LA FOTO DEL COMPROBANTE ------------------------------------------------------------------
//
// Viaja con el gasto o el pago; la caja la guarda en un lugar privado de la
// nube (sin link público). Necesita la caja 0.94.

async function cajaGuardaComprobantes (suc) {
  const f = (await leerResumen().catch(() => [])).find((x) => x.sucursal_id === suc)
  return !!(f && f.datos && f.datos.comprobantes)
}

// Devuelve { nodo, imagen() }: el botón para sacarla y la vista chica.
function campoComprobante (suc) {
  let foto = null
  const zona = el('div', { clase: 'campo' })
  const entrada = el('input', { type: 'file', accept: 'image/*', estilo: { display: 'none' } })
  entrada.addEventListener('change', async () => {
    const archivo = entrada.files && entrada.files[0]
    entrada.value = ''
    if (!archivo) return
    try { foto = await achicarFoto(archivo, 1400) } catch (err) { return toast(err.message, 'mal') }
    pintar()
  })
  const pintar = () => poner(zona, 'Foto del comprobante', entrada, foto
    ? el('div', { clase: 'fila', estilo: { justifyContent: 'flex-start' } }, el('img', { src: foto, alt: 'Comprobante', clase: 'mini-comprobante' }), el('button', { clase: 'btn chico', type: 'button', onclick: () => { foto = null; pintar() } }, 'Sacar'))
    : el('button', { clase: 'btn', type: 'button', onclick: () => entrada.click() }, icono('foto'), 'Agregar foto'))
  pintar()
  zona.style.display = 'none'
  cajaGuardaComprobantes(suc).then((si) => { if (si) zona.style.display = '' })
  return { nodo: zona, imagen: () => (foto ? foto.split(',')[1] : undefined) }
}

function botonVerComprobante (foto, suc) {
  if (!foto) return null
  return el('button', { clase: 'btn ancho', estilo: { marginTop: '10px' }, onclick: (ev) => {
    const b = ev.currentTarget
    b.disabled = true
    b.textContent = 'Pidiéndosela a la caja…'
    const volver = () => { b.disabled = false; poner(b, icono('foto'), 'Ver el comprobante') }
    mandarOrden(suc, 'comprobante_ver', { foto }, { callado: true, silencioso: true, texto: 'Ver un comprobante', alTerminar: (r) => {
      const url = r.estado === 'aplicada' && ((r.resultado || {}).datos || {}).url
      volver()
      if (!b.isConnected) return
      if (!url) return toast((r.resultado || {}).error || 'No se pudo traer la foto', 'mal')
      abrirHoja({ titulo: 'Comprobante', completa: true, cuerpo: el('img', { src: url, alt: 'Comprobante', estilo: { width: '100%', borderRadius: '12px' } }) })
    } }).then(() => { if (!S.enLinea) { volver(); toast('Sin conexión: el comprobante se ve con internet.', 'mal') } })
  } }, icono('foto'), 'Ver el comprobante')
}

// --- MAS ---------------------------------------------------------------------------------------

const TEMAS_MAS = [
  ['Ventas y plata', ['metricas', 'reportes', 'caja', 'gastos', 'apagar', 'plata', 'cierres', 'cierresemana', 'cierremes', 'medios']],
  ['Clientes y pedidos', ['clientes', 'encargos', 'tienda', 'mayorista', 'promos']],
  ['Mercadería', ['recibir', 'contar', 'stock', 'pasar', 'reponer', 'faltantes', 'proveedores', 'produccion', 'vencimientos', 'perdidas', 'fotos', 'envases', 'rubrosganancia']],
  ['Equipo', ['personal']],
  ['La app', ['claude', 'avisos', 'mandado', 'historial', 'ajustes']]
]
// Lo que uno quiere hacer, con sus palabras, y a qué pantalla va.
const TAREAS_MAS = [
  ['Cargar un gasto', 'gastos', 'luz agua alquiler flete factura pagar'],
  ['Crear un producto', 'productos', 'nuevo alta agregar', () => hojaNuevoProducto({}), 'productoNuevo'],
  ['Cambiar o aumentar precios', 'productos', 'subir precio aumento remarcar', null, 'editarPrecios'],
  ['Anular una venta', 'ventas', 'borrar ticket cancelar'],
  ['Devolver productos de una venta', 'ventas', 'devolucion cambio'],
  ['Buscar una venta vieja', 'ventas', 'ticket fecha dia anterior historial'],
  ['Cobrarle a un cliente', 'clientes', 'fiado cuenta corriente deuda debe pago'],
  ['Mandar un resumen de cuenta', 'clientes', 'pdf whatsapp fiado'],
  ['Ver a quién le transferí', 'plata', 'mercado pago transferencia salio plata movimientos aclarar', () => ir('plata', { ver: 'mp' })],
  ['Contar el efectivo que retiré', 'plata', 'efectivo retirado saldo caja fuerte sobre contar', () => ir('plata', { ver: 'efectivo' })],
  ['Pagarle a un proveedor', 'apagar', 'boleta factura deuda vence'],
  ['Ver cuánto me debe cada sucursal de la producción', 'produccion', 'fabrica propia cuenta saldo pago'],
  ['Hacer un pedido a un proveedor', 'reponer', 'comprar reponer falta'],
  ['Cargar lo que llegó', 'recibir', 'mercaderia boleta remito ingreso'],
  ['Corregir el stock', 'stock', 'ajustar cantidad negativo inventario'],
  ['Mandar mercadería a la otra sucursal', 'pasar', 'transferir pase enviar'],
  ['Anotar una rotura o robo', 'perdidas', 'roto vencido perdida merma'],
  ['Pagar sueldos', 'personal', 'empleado adelanto horas quincena'],
  ['Cargar horarios', 'personal', 'turno empleado semana'],
  ['Apagar la tienda online', 'tienda', 'pagina web horario envio alias'],
  ['Sacar un producto de la tienda online', 'tienda', 'ocultar pagina web'],
  ['Hacer una promo o un combo', 'promos', 'oferta descuento 2x1'],
  ['Ver faltantes de caja', 'cierres', 'arqueo falta sobra plata turno'],
  ['Elegir qué avisos me llegan', 'avisos', 'notificaciones no molestar silencio'],
  ['Agrandar la letra', 'ajustes', 'tamaño texto grande ver'],
  ['Cambiar el tema claro u oscuro', 'ajustes', 'noche modo color'],
  ['Ponerle PIN a la app', 'ajustes', 'clave bloqueo seguridad'],
  ['Confirmar pagos de clientes', 'pagosclientes', 'pago pendiente cuenta corriente confirmar rechazar cobro'],
  ['Ver quién cambió algo', 'historial', 'auditoria cambios registro']
]
const OTRAS_PALABRAS = { metricas: 'dashboard ganancia grafico', caja: 'turno cajon efectivo retiro', cierres: 'arqueo turno', medios: 'comision tarjeta recargo', encargos: 'pedidos clientes', reponer: 'pedido sugerido', apagar: 'deuda boletas', rubrosganancia: 'margen', mandado: 'enviado no entro error', envases: 'botella cajon deposito' }

const pantallasDeMas = (id) => SECCIONES[id] && seccionPermitida(id) && SECCIONES[id].grupo !== 'oculto' && !(id === 'claude' && !conClaude())
// Lo que coincide con lo escrito: pantallas y tareas.
function buscarEnMas (q) {
  const ids = Object.keys(SECCIONES).filter((id) => pantallasDeMas(id) && coincide(SECCIONES[id].nombre + ' ' + (OTRAS_PALABRAS[id] || ''), q))
  const tareas = TAREAS_MAS.filter(([t, id, pal, , permiso]) => pantallasDeMas(id) && (!permiso || puede(permiso)) && coincide(t + ' ' + pal, q))
  return { ids, tareas }
}
const filaTarea = ([t, id, , fn], antes) => el('button', { clase: 'item', onclick: () => { if (antes) antes(); luegoDeAtras(() => (fn ? fn() : ir(id))) } },
  el('span', { clase: 'ico', estilo: { color: 'var(--acento)' } }, icono(SECCIONES[id].icono)), el('div', { clase: 'cuerpo' }, el('b', {}, t), el('div', { clase: 'sub' }, SECCIONES[id].nombre)), icono('flecha'))

function secMas () {
  const usados = new Set(TEMAS_MAS.flatMap((t) => t[1]).concat(abajo()))
  // Una pantalla nueva que nadie puso en un tema igual aparece.
  const sueltas = Object.keys(SECCIONES).filter((id) => pantallasDeMas(id) && !usados.has(id) && SECCIONES[id].grupo !== 'principal')
  const boton = (id) => el('button', { clase: 'acceso', onclick: () => ir(id) },
    el('span', { clase: 'ico' }, icono(SECCIONES[id].icono)), SECCIONES[id].nombre,
    id === 'avisos' ? el('span', { clase: 'insignia', 'data-insignia': '', estilo: { display: 'none' } }) : null)
  const grilla = (ids) => el('div', { clase: 'mas-grilla' }, ids.map(boton))
  const busca = el('input', { type: 'search', placeholder: '¿Qué querés hacer?', enterkeyhint: 'search' })
  const zona = el('div', {})
  const pintar = () => {
    const q = busca.value.trim()
    if (!q) {
      poner(zona, TEMAS_MAS.concat(sueltas.length ? [['Otras', sueltas]] : []).map(([t, ids]) => {
        const van = ids.filter(pantallasDeMas)
        return van.length ? [el('h3', {}, t), grilla(van)] : null
      }))
      contarAvisos()
      return
    }
    const r = buscarEnMas(q)
    poner(zona,
      r.tareas.length ? el('div', { clase: 'tarjeta sin-relleno' }, el('div', { clase: 'lista' }, r.tareas.map((t) => filaTarea(t)))) : null,
      r.ids.length ? [el('h3', {}, 'Pantallas'), grilla(r.ids)] : null,
      !r.ids.length && !r.tareas.length ? el('div', { clase: 'tarjeta' }, vacio('No hay ninguna pantalla con "' + q + '".', 'buscar', el('button', { clase: 'btn', onclick: () => abrirBuscador(q) }, 'Buscarlo en productos y clientes'))) : null)
  }
  busca.addEventListener('input', pintar)
  pintar()
  pintarSeccion('mas',
    cabecera('Más', S.negocio + (esEncargado() ? ' · encargado' : '')),
    el('div', { clase: 'buscador' }, icono('buscar'), busca, botonVoz(busca)),
    zona)
}

// --- ESTE CELULAR EN LA CUENTA ---------------------------------------------------------------------
//
// Cada celular se anota en su propia cuenta (nombre, versión y última vez).
// La caja muestra la lista y puede sacar uno: la app se entera al abrirse. Para
// un celular robado sirve más "Cerrar sesión" en la caja, que corta en la nube.

function esteCelular () {
  let id = leerLocal('bs.celular', '')
  if (!id) { id = uuid().slice(0, 8); guardarLocal('bs.celular', id) }
  return 'cel_' + String(id).replace(/[^\w]/g, '')
}
function nombreDelCelular () {
  const ua = navigator.userAgent
  const que = /iphone/i.test(ua) ? 'iPhone' : /ipad/i.test(ua) ? 'iPad' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Compu con Windows' : /macintosh/i.test(ua) ? 'Mac' : 'Otro equipo'
  const modelo = /Android [\d.]+; ([^;)]+?)(?: Build|\)|;)/.exec(ua)
  return que + (modelo && modelo[1].trim().length > 1 ? ' ' + modelo[1].trim().slice(0, 24) : '')
}
async function anunciarCelular () {
  if (!S.sb || !navigator.onLine || !S.sb.auth.getUser) return
  try {
    const { data } = await S.sb.auth.getUser()
    const u = data && data.user
    if (!u) return
    const yo = esteCelular()
    if (((u.app_metadata || {}).celulares_fuera || []).includes(yo)) {
      await salirDelTodo()
      try { localStorage.removeItem(conEspacio('bs.celular')) } catch (e) {}
      return pantallaEntrar('Este celular se sacó desde la caja. Para volver a usarlo, entrá de nuevo.')
    }
    const ya = (u.user_metadata || {})[yo]
    if (ya && ya.v === VERSION_APP && Date.now() - new Date(ya.t).getTime() < 6 * 3600000) return
    await S.sb.auth.updateUser({ data: { [yo]: { n: nombreDelCelular(), v: VERSION_APP, t: new Date().toISOString() } } })
  } catch (e) { /* sin internet: la próxima */ }
}

seccion('fotos', { nombre: 'Fotos de productos', corto: 'Fotos', icono: 'foto', grupo: 'mercaderia', fn: secFotos })
seccion('mas', { nombre: 'Más', icono: 'mas', grupo: 'oculto', fn: secMas })
