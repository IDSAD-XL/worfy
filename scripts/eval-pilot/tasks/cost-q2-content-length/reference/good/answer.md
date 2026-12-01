In res.send, lib/response.js:178-195: the "populate Content-Length" block measures the chunk and calls this.set('Content-Length', len).
