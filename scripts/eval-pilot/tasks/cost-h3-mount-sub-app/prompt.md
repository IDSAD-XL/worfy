I'm trying to figure out what actually happens in Express when you mount one app inside another, like `app.use("/admin", adminApp)`. Can you walk me through it in the source? Specifically:

- What changes on `adminApp` when it gets mounted? I know there's a `mountpath` and a `parent` somewhere, and a "mount" event, but I don't know where they're set or what else happens at that point.
- When a request comes in for `/admin/users`, how does it get from the parent's router to the sub-app's own handlers? What happens to `req.url`, `req.baseUrl`, and `req.app` on the way in, and are they put back when the request leaves the sub-app?
- How do settings get from the parent to the sub-app? For example, if the parent sets `view engine` or `trust proxy` and the sub-app doesn't, does the sub-app see the parent's value? Is that a copy made at mount time or a live lookup? Are any settings deliberately not inherited?
- Is there anything else the sub-app inherits, like `res.locals`/`app.locals`, the view engines, or `req.res` prototypes?

Please name the specific files and functions for each step (for example, which function in `lib/application.js` handles the mount, and what in `lib/router` or the `router` package does the URL stripping). Don't just describe it in general terms. If the answer is different between Express 4 and Express 5, tell me which version you're describing.