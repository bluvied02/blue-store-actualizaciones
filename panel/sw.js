// El que trabaja por detras de la app:
//   - Guarda la app (las pantallas, no los datos) para que abra sin internet.
//     Primero pide la version nueva; si no hay conexion, usa la guardada.
//   - Recibe las notificaciones aunque la app este cerrada.
// Los datos del negocio los guarda la app misma (IndexedDB), no esto.

// El cache de cada app por separado (la de Blue Store y la de cada cliente
// comparten dominio): al actualizarse, cada una borra solo los suyos.
const ESPACIO = /\/paneles\//.test(self.registration.scope) ? new URL(self.registration.scope).pathname : ''
const PREFIJO = ESPACIO ? 'cliente|' + ESPACIO + '|v' : 'bs-panel-v'
const VERSION = PREFIJO + '13-52'
const APP = ['./', 'index.html', 'estilos.css?v=13.52', 'app.js?v=13.52', 'lector.js?v=13.52', 'productos.js?v=13.52', 'perdidas.js?v=13.52', 'negocio.js?v=13.52', 'promociones.js?v=13.52', 'local.js?v=13.52', 'otros.js?v=13.52', 'utiles.js?v=13.52', 'tienda-online.js?v=13.52', 'produccion.js?v=13.52', 'claude.js?v=13.52', 'avisos.js?v=13.52', 'inicio.js?v=13.52', 'personal.js?v=13.52', 'configuracion.js?v=13.52', 'cierres.js?v=13.52', 'plata.js?v=13.52', 'salidas.mjs?v=13.52', 'efectivo.mjs?v=13.52', 'formato.mjs', 'mayorista-calculo.js?v=13.52', 'mayorista.js?v=13.52', 'metricas-calculo.js?v=13.52', 'metricas.js?v=13.52', 'personal-calculo.js?v=13.52', 'manifest.webmanifest', 'icono-192.png', 'icono-512.png']
// Las librerias van en un cache aparte que no se borra al actualizar la app:
// el lector de codigos del iPhone (ZXing) se bajaba la primera vez y despues
// de cada version nueva se perdia, y sin internet la camara no leia.
const LIBRERIAS = ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.117.2/dist/umd/supabase.min.js', 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js']
const CACHE_LIBRERIAS = PREFIJO.replace(/v$/, '') + 'librerias'

self.addEventListener('install', (ev) => {
  ev.waitUntil(Promise.all([
    caches.open(VERSION).then((c) => Promise.all(APP.map((u) => c.add(u).catch(() => null)))),
    caches.open(CACHE_LIBRERIAS).then((c) => Promise.all(LIBRERIAS.map((u) => c.match(u).then((ya) => ya || c.add(u).catch(() => null)))))
  ]).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (ev) => {
  ev.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith(PREFIJO) && k !== VERSION && k !== CACHE_LIBRERIAS).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', (ev) => {
  const req = ev.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  // Las librerias (con version en la direccion): de lo guardado, y si no, de internet.
  if (url.hostname === 'cdn.jsdelivr.net') {
    ev.respondWith(caches.match(req).then((r) => r || fetch(req).then((resp) => {
      if (resp.ok) { const copia = resp.clone(); caches.open(CACHE_LIBRERIAS).then((c) => c.put(req, copia)) }
      return resp
    })))
    return
  }
  // La app: primero la version nueva; sin internet, la guardada.
  if (url.origin === self.location.origin) {
    ev.respondWith(fetch(req, { cache: 'no-cache' }).then((resp) => {
      if (resp.ok && !url.pathname.endsWith('proyecto.json')) { const copia = resp.clone(); caches.open(VERSION).then((c) => c.put(req, copia)) }
      return resp
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))))
  }
  // Lo demas (la nube con los datos) pasa directo: los datos los guarda la app.
})

// La caja dice que abre cada aviso (d.ruta); esto es para las que no se actualizaron.
const PANTALLA_DE = { pedido: 'reponer', reponer: 'reponer', encargo: 'encargos', pago: 'apagar', deuda: 'clientes', personal: 'personal', caja: 'caja', gasto: 'caja', semana: 'reportes' }

self.addEventListener('push', (ev) => {
  let d = {}
  try { d = ev.data ? ev.data.json() : {} } catch (e) { d = { title: 'Aviso', body: ev.data ? ev.data.text() : '' } }
  ev.waitUntil(self.registration.showNotification(d.title || 'Aviso del negocio', {
    body: d.body || '',
    icon: 'icono-192.png',
    badge: 'icono-192.png',
    tag: d.tag || undefined,
    // Los avisos de pedidos abren Reponer, donde se manda en un toque; los
    // pedidos de la tienda online, Encargos.
    // Lo que trae 'ruta' abre eso mismo (la boleta que mandó Claude).
    data: { url: /^#\/\w+(\?[\w=&%.~-]*)?$/.test(d.ruta || '') ? './' + d.ruta : './#/' + (PANTALLA_DE[d.tipo] || 'avisos') }
  }))
})

self.addEventListener('notificationclick', (ev) => {
  ev.notification.close()
  ev.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ventanas) => {
    const url = (ev.notification.data && ev.notification.data.url) || './'
    for (const v of ventanas) if ('focus' in v) { if (v.navigate && url !== './') v.navigate(url).catch(() => {}); v.postMessage({ abrir: url.replace(/^\.\//, '') }); return v.focus() }
    return self.clients.openWindow(url)
  }))
})
