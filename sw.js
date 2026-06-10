"use strict";

const APP_CACHE = "ndlocr-lite-web-shell-v2";
const ASSET_CACHE = "ndlocr-lite-web-assets-v2";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.json",
  "./icons/icon.svg",
  "./vendor/js-yaml/js-yaml.min.js",
  "./vendor/onnxruntime-web/ort.min.js",
  "./vendor/onnxruntime-web/ort-wasm-simd-threaded.mjs",
  "./vendor/onnxruntime-web/ort-wasm-simd-threaded.wasm",
  "./vendor/onnxruntime-web/ort-wasm-simd-threaded.jsep.mjs",
  "./vendor/onnxruntime-web/ort-wasm-simd-threaded.jsep.wasm",
  "./config/ndl.yaml",
  "./config/NDLmoji.yaml"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key !== APP_CACHE && key !== ASSET_CACHE)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  event.respondWith(
    caches.match(event.request)
      .then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((response) => {
          if (!response || !response.ok) return response;
          const requestUrl = new URL(event.request.url);
          if (requestUrl.origin === self.location.origin) {
            const copy = response.clone();
            caches.open(ASSET_CACHE).then((cache) => cache.put(event.request, copy));
          }
          return response;
        });
      })
  );
});
