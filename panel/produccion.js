'use strict'
// LA PRODUCCION PROPIA (solo el dueño)
//
// Lo que cada sucursal recibe de la produccion queda como deuda con el dueño,
// solo, sin anotarlo en ningun lado. Aca se ve cuanto debe cada una, de donde
// sale, y se anotan los pagos. La cuenta la hace la caja (produccion.js) y la
// sube con la clave 'produccion'.

const NOMBRE_MOV_PROD = { recibido: 'Mercadería recibida', boleta: 'Boleta cargada', pago: 'Pago', devolucion: 'Devolución' }
const textoSaldoProd = (s) => s > 0 ? 'debe ' + plata(s) : s < 0 ? plata(-s) + ' a favor' : 'al día'
const fechaCortaProd = (f) => f ? f.slice(8, 10) + '/' + f.slice(5, 7) : ''

async function secProduccion () {
  if (!S.sucursal) return pintarSeccion('produccion', cabecera('Producción'), el('div', { clase: 'tarjeta' }, vacio('Todavía no hay sucursales conectadas.', 'proveedores')))
  const suc = S.sucursal
  const todos = await leerDatos('produccion').catch(() => ({}))
  const c = datosDe(todos, suc)
  const cuentas = (S.sucursales || []).map((s) => ({ id: s.id, nombre: s.nombre, c: datosDe(todos, s.id) })).filter((x) => x.c)
  if (!c) {
    return pintarSeccion('produccion', cabecera('Producción', nombreSucursal(suc)), selectorProduccion(cuentas, suc), el('div', { clase: 'tarjeta' },
      vacio('Esta sucursal todavía no tiene la cuenta de producción. Aparece sola cuando la caja está actualizada y el nombre del proveedor termina en PRODUCCION.', 'proveedores')))
  }
  const filas = c.movimientos || []
  const zona = el('div', { clase: 'tarjeta sin-relleno' })
  let ver = 60
  const pintar = () => poner(zona, filas.length ? el('div', { clase: 'lista' },
    filas.slice(0, ver).map((m) => el('button', { clase: 'item', onclick: () => hojaMovProduccion(suc, m) },
      el('div', { clase: 'cuerpo' },
        el('b', {}, NOMBRE_MOV_PROD[m.t] || m.t),
        el('div', { clase: 'sub' }, [fechaCortaProd(m.f), m.n || null, m.l ? m.l.length + (m.l.length === 1 ? ' producto' : ' productos') : null, m.u || null, m.es ? 'costo estimado' : null].filter(Boolean).join(' · '))),
      el('div', { clase: 'fin', estilo: { textAlign: 'right' } },
        el('b', { clase: m.h ? 'verde' : '' }, (m.h ? '− ' : '+ ') + plata(m.h || m.d || 0)),
        el('div', { clase: 'sub' }, 'queda ' + plata(m.s))))),
    filas.length > ver ? el('button', { clase: 'item', onclick: () => { ver += 100; pintar() } }, el('div', { clase: 'cuerpo' }, el('b', {}, 'Ver más'))) : null) : vacio('Todavía no se recibió nada de la producción.', 'proveedores'))
  pintar()
  pintarSeccion('produccion',
    cabecera('Producción', c.proveedor + ' · ' + nombreSucursal(suc), el('button', { clase: 'btn', onclick: () => hojaArranqueProduccion(suc, c) }, icono('editar'), 'Desde cuándo')),
    selectorProduccion(cuentas, suc),
    el('div', { clase: 'kpis' },
      kpi(c.saldo < 0 ? 'A favor de la sucursal' : 'Te debe', plata(Math.abs(c.saldo)), c.desde ? 'desde el ' + fechaCortaProd(c.desde) : 'desde siempre', { clase: 'principal' }),
      kpi('Recibió', plata(c.recibido), c.saldoInicial ? 'más ' + plata(c.saldoInicial) + ' de antes' : 'a precio de costo', {}),
      kpi('Pagó', plata(c.pagado), 'con lo devuelto', {})),
    c.estimado || c.sinValor ? el('div', { clase: 'aviso' }, el('b', {}, 'Hay mercadería sin costo cargado'),
      (c.estimado ? plata(c.estimado) + ' están calculados con el último costo de cada producto. ' : '') + (c.sinValor ? c.sinValor + (c.sinValor === 1 ? ' producto no tiene' : ' productos no tienen') + ' ningún costo y suman cero. ' : '') + 'Se corrige solo cuando cargás los costos en Recibir.') : null,
    el('button', { clase: 'btn primario grande', estilo: { width: '100%', margin: '4px 0 12px' }, onclick: () => hojaPagoProduccion(suc, c) }, icono('gastos'), 'Anotar un pago'),
    el('h3', {}, 'Movimientos'), zona)
}

// Cuanto debe cada sucursal, una al lado de la otra.
function selectorProduccion (cuentas, suc) {
  if (cuentas.length < 2) return null
  return el('div', { clase: 'tarjeta sin-relleno' }, el('div', { clase: 'lista' },
    cuentas.map((x) => el('button', { clase: 'item', onclick: () => { if (x.id !== suc) cambiarSucursal(x.id) } },
      el('div', { clase: 'cuerpo' }, el('b', {}, x.nombre), el('div', { clase: 'sub' }, x.id === suc ? 'La que estás viendo' : 'Tocá para verla')),
      el('div', { clase: 'fin' }, el('b', { clase: x.c.saldo > 0 ? 'ambar' : 'verde' }, textoSaldoProd(x.c.saldo))))),
    el('div', { clase: 'item' }, el('div', { clase: 'cuerpo' }, el('b', {}, 'Entre todas')), el('div', { clase: 'fin' }, el('b', {}, textoSaldoProd(cuentas.reduce((s, x) => s + x.c.saldo, 0)))))))
}

function hojaMovProduccion (suc, m) {
  const anulable = m.t === 'pago'
  abrirHoja({
    titulo: (NOMBRE_MOV_PROD[m.t] || m.t) + ' · ' + plata(m.h || m.d || 0),
    cuerpo: el('div', {},
      el('div', { clase: 'sub', estilo: { whiteSpace: 'normal', marginBottom: '8px' } }, [m.f.split('-').reverse().join('/'), m.n ? 'N° ' + m.n : null, m.u ? (m.h ? 'lo anotó ' : 'lo recibió ') + m.u : null, m.x].filter(Boolean).join(' · ')),
      m.es ? el('div', { clase: 'aviso' }, plata(m.es) + ' están calculados con el último costo: esa recepción todavía no tiene los costos cargados.') : null,
      m.l ? el('div', { clase: 'lista' }, m.l.map((l) => el('div', { clase: 'item' }, el('div', { clase: 'cuerpo' }, el('b', {}, l[0]), el('div', { clase: 'sub' }, unidades(l[1]) + (l[2] == null ? ' · sin costo' : ' × ' + plataExacta(l[2])))),
        el('div', { clase: 'fin' }, l[2] == null ? '—' : plata(Math.round(l[1] * l[2] / 1000)))))) : null),
    botones: anulable ? [{ texto: 'Anular este pago', alTocar: async () => {
      const motivo = prompt('¿Por qué lo anulás?')
      if (!motivo || !motivo.trim()) return
      cerrarHoja()
      await mandarOrden(suc, m.ac ? 'produccion_pago_anular' : 'deuda_pago_anular', m.ac ? { id: m.id, motivo: motivo.trim() } : { deudaId: m.de, pagoId: m.id, motivo: motivo.trim() }, { texto: 'Anular un pago de producción', alTerminar: () => refrescarSeccion() })
    } }] : []
  })
}

function hojaPagoProduccion (suc, c) {
  const importe = el('input', { type: 'text', inputmode: 'decimal', clase: 'plata-grande', valor: c.saldo > 0 ? plataExacta(c.saldo) : '' })
  const medio = el('select', {}, [['transferencia', 'Transferencia'], ['mercado_pago', 'Mercado Pago'], ['efectivo', 'Efectivo (de afuera de la caja)'], ['otro', 'Otro']].map(([v, t]) => el('option', { valor: v }, t)))
  const fecha = el('input', { type: 'date', valor: hoyISO(), max: hoyISO() })
  const nota = el('input', { type: 'text', maxlength: '120', placeholder: 'Opcional' })
  abrirHoja({
    titulo: 'Pago de ' + nombreSucursal(suc),
    cuerpo: el('div', {},
      el('div', { clase: 'sub', estilo: { marginBottom: '8px' } }, 'Hoy ' + textoSaldoProd(c.saldo)),
      el('label', { clase: 'campo' }, 'Cuánto pagó', importe),
      el('div', { clase: 'dos' }, el('label', { clase: 'campo' }, 'Cómo', medio), el('label', { clase: 'campo' }, 'Fecha', fecha)),
      el('label', { clase: 'campo' }, 'Nota', nota),
      el('p', { clase: 'sub', estilo: { whiteSpace: 'normal' } }, 'Solo lo anota: no mueve plata. Primero cubre las boletas de la producción que estén en A pagar, empezando por la que vence antes.')),
    botones: [{ texto: 'Anotar el pago', primario: true, alTocar: async () => {
      const n = aCentavos(importe.value)
      if (!Number.isFinite(n) || n <= 0) return toast('Escribí cuánto pagó', 'mal')
      if (n > Math.max(0, c.saldo) && !confirm('Es más de lo que debe. Los ' + plata(n - Math.max(0, c.saldo)) + ' de más quedan a favor de la sucursal. ¿Está bien?')) return
      cerrarHoja()
      await mandarOrden(suc, 'produccion_pagar', { importe: n, medio: medio.value, fecha: fecha.value, nota: nota.value.trim() }, { texto: 'Pago a la producción', alTerminar: () => refrescarSeccion() })
    } }]
  })
}

// Lo de antes de esa fecha ya se arreglo: la cuenta arranca ahi.
function hojaArranqueProduccion (suc, c) {
  const desde = el('input', { type: 'date', valor: c.desde || '', max: hoyISO() })
  const saldo = el('input', { type: 'text', inputmode: 'decimal', valor: c.saldoInicial ? plataExacta(c.saldoInicial) : '', placeholder: '0' })
  abrirHoja({
    titulo: 'Desde cuándo se cuenta',
    cuerpo: el('div', {},
      el('p', { clase: 'sub', estilo: { whiteSpace: 'normal', marginTop: 0 } }, 'Si lo de antes ya lo arreglaron, poné desde qué día contar y cuánto debía ' + nombreSucursal(suc) + ' ese día. Sin fecha se cuenta todo.'),
      el('label', { clase: 'campo' }, 'Contar desde el', desde),
      el('label', { clase: 'campo' }, 'Ya debía', saldo)),
    botones: [{ texto: 'Guardar', primario: true, alTocar: async () => {
      const n = saldo.value.trim() ? aCentavos(saldo.value) : 0
      if (!Number.isFinite(n)) return toast('No entiendo ese importe', 'mal')
      cerrarHoja()
      await mandarOrden(suc, 'produccion_ajustar', { desde: desde.value || null, saldoInicial: n }, { texto: 'Cuenta de producción', alTerminar: () => refrescarSeccion() })
    } }]
  })
}

seccion('produccion', { nombre: 'Producción', icono: 'proveedores', grupo: 'negocio', fn: secProduccion })
