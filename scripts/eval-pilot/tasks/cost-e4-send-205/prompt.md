In Express, `res.send()` doesn't handle 205 Reset Content correctly. Per RFC 9110, a 205 response must not include content. Right now, if a handler calls `res.status(205).send("anything")`, the string goes out as the body, and the Content-Type and Content-Length headers describe that body.

Please change `res.send` so that a 205 response always goes out with an empty body, whatever was passed in. In particular:

- `res.status(205).send("anything")` should send an empty body with `Content-Length: 0`.
- Any `Content-Type` and `Transfer-Encoding` headers that would describe the dropped body should be removed.
- 204 and 304 should keep working exactly as they do now. Don't change the behavior for any other status code.

Add tests next to the existing `res.send` tests. They should cover a 205 with a string body, a Buffer body and an object/JSON body (for example via `res.json`). In each case, assert that the body is empty and that `Content-Length` is `0`. Run the full test suite and make sure everything passes.