In this Express codebase, walk me through what happens when a route handler calls `res.sendFile(path)`. I want to know how the file actually gets streamed to the client: where the path gets checked and resolved, what Express hands the work off to, and how the bytes reach the response.

Then explain how errors and edge cases get reported back, in particular:

- the file doesn't exist
- the path points to a directory instead of a file
- the client disconnects or aborts the request before the transfer finishes

For each case, tell me what error is produced, what status code or `code` it carries, and whether it goes to the optional callback or to `next()`. Also say what happens when no callback is passed.

Name the specific files and functions involved at each step, both in Express itself and in any dependency it delegates to (such as `send` or `on-finished`), so I can follow the code path myself.