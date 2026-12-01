When one of my route handlers calls `res.render("page")`, what actually happens inside Express? I want to understand how it goes from the string "page" to a real template file on disk, and how it decides which template engine renders that file. Please walk through it step by step, starting at `res.render` and ending when the rendered HTML is sent back. Name the source files and the specific functions involved at each step (for example, where `res.render` hands off to the app, where the view gets looked up, and where the engine is called). Also cover:

- how the `views` and `view engine` settings are used, and what happens when "page" has no file extension
- how the file path is resolved, including what happens when `views` is set to an array of directories
- how Express picks the engine for a file extension, what `app.engine()` registers, and what happens when no engine has been registered for that extension
- whether lookups are cached, and which setting controls that
- what happens if the template file can't be found, and where that error comes from