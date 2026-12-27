const APP_VERSION = '__APP_VERSION__'
const CACHE_NAME = 'hangot-reader-' + APP_VERSION
const APP_ROOT = new URL('./', self.registration.scope)
const APP_SHELL = [
  APP_ROOT.href,
  new URL('index.html?v=' + APP_VERSION, APP_ROOT).href,
  new URL('style.css?v=' + APP_VERSION, APP_ROOT).href,
  new URL('reader.js?v=' + APP_VERSION, APP_ROOT).href,
  new URL('camera.js?v=' + APP_VERSION, APP_ROOT).href,
  new URL('manifest.webmanifest', APP_ROOT).href,
  new URL('favicon.svg', APP_ROOT).href,
  new URL('apple-touch-icon.png', APP_ROOT).href,
  new URL('icon-192.png', APP_ROOT).href,
  new URL('icon-512.png', APP_ROOT).href,
  new URL('icon-maskable-512.png', APP_ROOT).href,
  new URL('PretendardVariable.woff2', APP_ROOT).href
]

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key.startsWith('hangot-reader-') && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== APP_ROOT.origin || !url.href.startsWith(APP_ROOT.href)) return

  // Ask GitHub Pages for a fresh document whenever the home-screen app opens.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, {cache: 'no-store'})
        .then(response => {
          if (response.ok) {
            const copy = response.clone()
            caches.open(CACHE_NAME).then(cache => cache.put(request, copy))
          }
          return response
        })
        .catch(() => caches.match(request).then(cached => cached || caches.match(APP_ROOT.href)))
    )
    return
  }

  event.respondWith(
    caches.match(request).then(cached => {
      if (cached) return cached
      return fetch(request).then(response => {
        if (response.ok) {
          const copy = response.clone()
          caches.open(CACHE_NAME).then(cache => cache.put(request, copy))
        }
        return response
      })
    })
  )
})
