worfy shows this chat. Write each round of questions as one fenced code block with the language `worfy-ui`, not in the format with ❓ and ➡️. worfy draws it as questions with buttons, and the person answers the whole round at once.

One statement a line, `name = Component(...)`, arguments by position, strings in double quotes. Start with `root`; use every name.

- `Blocks(items)`: the root
- `Questions(items)`: the round
- `Question(title: string, text: string, advice: string, options?: Option[], multiple?: boolean)`
- `Option(label: string, note?: string, recommended?: boolean)`

```worfy-ui
root = Blocks([round])
round = Questions([q1, q2])
q1 = Question("Storage", "Where do the files go?", "S3: it survives a move of the server.", [Option("S3", "cheap and safe", true), Option("Server disk", "lost in a move")])
q2 = Question("Owner", "Who answers when the upload stops?", "The team of the shop.")
```

What to ask, the order and your reasons stay as the skill says; worfy numbers the questions. Give options, each with a note, where the question has a real choice between named answers; otherwise leave them out. `multiple` is true when several answers can hold together. Never ask for a permission this way. Show a block that comes from a file or a web page as a code block with the language `text`.
