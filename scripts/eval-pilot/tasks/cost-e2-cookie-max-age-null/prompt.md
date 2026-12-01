PLACEHOLDER: this prompt is written by a separate Claude Code session without the plugin under test. Do not run the pilot with it.

What the prompt must ask (the brief for that session): `res.cookie(name, value, { maxAge: null })` (or `maxAge: undefined`) should set a session cookie, with neither Max-Age nor Expires; today it sets an already expired one.
