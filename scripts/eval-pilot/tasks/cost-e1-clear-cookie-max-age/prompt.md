PLACEHOLDER: this prompt is written by a separate Claude Code session without the plugin under test. Do not run the pilot with it.

What the prompt must ask (the brief for that session): a small change: `res.clearCookie(name, options)` should still clear the cookie when the caller passes `maxAge` in the options (today the maxAge wins and the cookie is set again instead of cleared).
