# reviewer: a UI ticket — screenshots in both themes

**UI ticket — screenshots in both themes.** A UI ticket is one whose diff changes what is visible on
screen: markup, styles, components, interface text. Its reviewer takes screenshots of a test build
and compares them with the project's design spec, if there is one: the brief gives the path,
otherwise `CLAUDE.md` / `AGENTS.md`, `rules.md` or `docs.context`; if you did not find it, say so,
do not guess the path. Build with `commands.build` in a tree where you are allowed to run things
(the paragraph above); the same files say how to open it. The server runs on a free port; stop it
before you answer. Screenshots — Playwright `page.screenshot()`, every affected screen in the light
and in the dark theme (`page.emulateMedia({ colorScheme })` or the app's theme switch — whichever
controls the theme), into your own scratchpad subdirectory:
`<scratchpad>/<your name>/screens/<screen>-light.png` and `…-dark.png`. Open every screenshot with
Read and look at it yourself; a mismatch with the spec is a finding with a reference to the
screenshot and to the code `path:line`. If you could not take them (the build fails, Playwright does
not install, you do not know the address) — that is a `[med]` finding with the reason, not a "could
not verify" line: screenshots can be automated, and the rule about manual checks below does not
apply to them. If the brief assigned screenshots to another reviewer — do not take them.
