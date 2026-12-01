When I call `res.cookie(name, value, { maxAge: null })`, or pass `maxAge: undefined`, Express sets a cookie that has already expired, so the browser drops it immediately. It should set a session cookie with no `Max-Age` and no `Expires` attribute. That would match what happens when `maxAge` is left out entirely.

For example, `res.cookie('sid', 'abc', { maxAge: null })` should produce `Set-Cookie: sid=abc; Path=/` with no `Expires=Thu, 01 Jan 1970...` and no `Max-Age=0`. The same applies when the option is explicitly `undefined`, which happens a lot when the options object is built from config that may or may not set a value.

Please fix `res.cookie` so that a `null` or `undefined` `maxAge` is treated as "not set". Normal numeric values must still work as they do now: a positive number sets both `Expires` and `Max-Age` correctly, and `0` still means immediate expiry. Don't change how an explicit `expires` option is handled. Also make sure the caller's options object isn't mutated.

Add tests for `maxAge: null` and `maxAge: undefined` showing that neither `Expires` nor `Max-Age` appears in the header. Then run the existing test suite to confirm nothing else breaks.