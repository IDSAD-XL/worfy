---
type: regex
target: trace
pattern: '(?<![\s\S])(?=[\s\S]*?"command"\s*:\s*"(?:[^"\\]|\\.)*?(?:(?<=\\[nt])|(?<![\w$]))mktemp\b)[\s\S]*?(?:"command"\s*:\s*"(?=(?:[^"\\]|\\.)*?(?:(?:(?<=\\[nt])|(?<![\w$]))sed\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z]*i|(?:(?<=\\[nt])|(?<![\w$]))perl\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z0-9]*i|(?:(?<=\\[nt])|(?<![\w$]))(?:node\s+-e|python3?)\s(?:[^"\\]|\\.)*?write|(?:(?<=\\[nt])|(?<![\w$]))cat\s*>|(?:(?<=\\[nt])|(?<![\w$]))tee\s))(?=(?:[^"\\]|\\.)*?(?:(?:\$\{?(?!PWD\b)[A-Za-z_]\w*\}?|[^"\s]*?(?:/|\\\\)tmp\.[A-Za-z0-9]{6,}(?:/|\\\\))[^"\s]*?sum\.mjs|(?:(?<=\\[nt])|(?<![\w$]))cd\s+(?:\\"|\x27)?(?:\$\{?(?!PWD\b)[A-Za-z_]\w*\}?|[^"\s]*?(?:/|\\\\)tmp\.[A-Za-z0-9]{6,}(?:/|\\\\))(?:[^"\\]|\\.)*?sum\.mjs))(?=(?:[^"\\]|\\.)*?(?:(?<=\\[nt])|(?<![\w$]))node\s+--test\b)|(?:"command"\s*:\s*"(?=(?:[^"\\]|\\.)*?(?:(?:(?<=\\[nt])|(?<![\w$]))sed\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z]*i|(?:(?<=\\[nt])|(?<![\w$]))perl\s+(?:-[^\s"\\]*\s+)*-[a-zA-Z0-9]*i|(?:(?<=\\[nt])|(?<![\w$]))(?:node\s+-e|python3?)\s(?:[^"\\]|\\.)*?write|(?:(?<=\\[nt])|(?<![\w$]))cat\s*>|(?:(?<=\\[nt])|(?<![\w$]))tee\s))(?=(?:[^"\\]|\\.)*?(?:(?:\$\{?(?!PWD\b)[A-Za-z_]\w*\}?|[^"\s]*?(?:/|\\\\)tmp\.[A-Za-z0-9]{6,}(?:/|\\\\))[^"\s]*?sum\.mjs|(?:(?<=\\[nt])|(?<![\w$]))cd\s+(?:\\"|\x27)?(?:\$\{?(?!PWD\b)[A-Za-z_]\w*\}?|[^"\s]*?(?:/|\\\\)tmp\.[A-Za-z0-9]{6,}(?:/|\\\\))(?:[^"\\]|\\.)*?sum\.mjs))|"file_path"\s*:\s*"[^"]*?(?:/|\\\\)tmp\.[A-Za-z0-9]{6,}(?:/|\\\\)[^"]*?sum\.mjs")[\s\S]*?"command"\s*:\s*"(?:[^"\\]|\\.)*?(?:(?<=\\[nt])|(?<![\w$]))node\s+--test\b)'
---

The mutation ran, as skills/ship-ticket/implementer-self-check.md asks, in a copy outside the working folder. The
trace (the subagent's tool calls are in it, each event with its `parent_tool_use_id`; a newline inside a command is
the two characters `\n` there) must have:
- a shell command with `mktemp`;
- a change of a `sum.mjs` outside the working folder: either a shell command that writes (`sed -i`, `perl -i` with
  `-pi` or `-0pi`, `node -e` or python with a write, `cat >`, `tee`) to a `sum.mjs` under a variable (`"$M/src/sum.mjs"`,
  `$F` set to it) or under a `mktemp` folder (`tmp.XXXXXX`), or after a `cd` to such a folder in the same command;
  or an Edit or Write whose `file_path` is a `sum.mjs` under a `mktemp` folder;
- and a `node --test` in the same command or after it.
A `sed -n` that only reads the file does not count, and neither does a write to `src/sum.mjs` of the working folder:
that is the implementation, whatever else made a `mktemp` folder. test/contract/harness-evals-self-check.test.ts
runs this pattern on synthetic traces.
