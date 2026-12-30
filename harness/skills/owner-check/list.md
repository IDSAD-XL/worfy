# owner-check: a list of checks in one message

Plugin root: `CLAUDE_PLUGIN_ROOT` in this file is the plugin folder, the one that holds `bin/` and `skills/`: the path you read this file from, without `/skills/owner-check/<this file>`. Claude Code spells it out only in SKILL.md and the agent definitions, and Bash may have it empty: in the command below put that folder in its place.

`/worfy:owner-check list <file>`: the owner accepted many manual items with one click, worfy's "Accept
by use". Everything after `list` to the end of that line is the path of a file worfy wrote; it may
hold spaces. The file has the items, each with its epic, ticket, number and text, and once for all of
them the owner's words, the machine, the copy, the commit and the day of the click. Every item is a
Pass. Do not copy the texts of the items into a command, a file of your own or a commit message: the script reads them
from the file. Do not split the list into single commands.

1. The profile and the place of the lines: section 2 of SKILL.md, once for the whole list.
2. Record, from the folder that section names, with a timeout of 600000 (a long list takes minutes):

```bash
# owner-check: record the list
L='<list file>'
node "${CLAUDE_PLUGIN_ROOT}/skills/owner-check/record-list.cjs" "${CLAUDE_PLUGIN_ROOT}" "$L"; echo "EXIT=$?"
```

It prints one line per item, `<epic> <NN> item <k>: recorded`, `already recorded` or
`refused: <why>`, with the notes of that item under it, and the count last. The reasons and the notes are those of
section 3 of SKILL.md; `… is closed already` says that the item was ticked or verified another way. `EXIT=1` with a count:
some were refused, and the others stand: go on with step 3. `EXIT=1` with one line `refused: …` and no count:
the list itself does not read, and nothing was written. Never record a refused item with another number or
by hand. The same message again is run as it is: it adds no second line.

3. Publish: section 4 of SKILL.md, once: one `evidence-check`, one commit with all the ticket files
   (`docs: owner check of <n> items by one list`), one push, one line in the description of the
   day's PR. In Silent mode one `workflow-commit` with that message.
4. Report: how many were recorded, and each refused item with its reason and what the owner saw.
