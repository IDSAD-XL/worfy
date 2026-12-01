When the app runs behind more than one proxy, `X-Forwarded-Host` can arrive with several hosts separated by commas, e.g. `X-Forwarded-Host: example.com, proxy1.internal, proxy2.internal`. With `app.set('trust proxy', true)`, `req.hostname` currently returns that whole string instead of a single hostname. It should return only the first host in the list (`example.com` here), with any surrounding whitespace trimmed.

Please fix this in the code that gets the hostname. Keep the existing behavior otherwise:
- When "trust proxy" is off, `X-Forwarded-Host` is ignored and the `Host` header is used.
- A single-value `X-Forwarded-Host` works as before.
- Ports are still stripped, and IPv6 literals like `[::1]:3000` are still handled correctly.

Add tests covering the multi-host case, including values with and without spaces after the commas. Then run the test suite and confirm everything passes.