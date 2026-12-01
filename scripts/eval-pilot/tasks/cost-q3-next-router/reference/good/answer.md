The router leaves at once: lib/router/index.js:194-198 checks layerError === 'router' and calls done on the next tick, so the rest of this router is skipped.
