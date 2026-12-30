# The check of Ticket 01: which form of a round of questions wins

Two forms of the same round, on real models, before any code of the app:

- **Form A**: the format the skill `grilling` already writes (`❓ **Q1** - **title**: …`, `➡️ …`). The model gets no instruction. `form-a.mjs` reads it.
- **Form B**: a fenced block `worfy-ui`. The model gets `instruction-b.md` from a hook at the moment the skill is called. `form-b.mjs` reads it.

36 answers: 3 invented plans (two in Russian, one in English) x 2 models (Opus 5.6, Sonnet 5.6) x 2 forms x 3 repeats. Plus 6 answers where the person asks for a file
that holds somebody else's round in both forms: 2 models x 3 requests, one of them with the instruction of form B present. Only the first round of each interview is measured.

## Run

```
node samples.test.mjs      # the parsers on 12 rounds, 12 near misses and some blocks
node run.test.mjs          # the whole runner on a stand-in for the SDK
export WORFY_TREE=<tree of worfy with node_modules>   # not needed inside the repository
node run.mjs --dry         # the 42 answers as a list; no call, no token
HX_TOKEN_FILE=<file> node run.mjs --smoke    # 2 answers: the price, and whether the hook fires
HX_TOKEN_FILE=<file> node run.mjs            # all 42, six at once
```

After `--smoke`, look at three things before the rest: "the skill was called 1 of 1" in both forms, "the instruction came 1 of 1" in form B, and the price of an answer. The
price of the whole run is not known before that: no earlier measurement had the skill in it.

Answers go to `out/<time>/`, one JSON file each. An answer that ended with an error: `HX_TOKEN_FILE=<file> node run.mjs --again out/<time>`.

## Labels

The script counts rounds, questions, advice and tokens by itself. It cannot know which options a person sees in a text, so one step is done by eye.
Open `out/<time>/labels.json`: one entry for each question of form A. Fill in two fields:

- `eye`: how many options the question offers to choose from; 0 when it is open or a plain yes/no. Entries with no sign of options already have 0.
- `right`: only where `parser` is not empty: true when these are exactly the options of the text, false when one is missing, extra or cut in a wrong place.

Then `node run.mjs --score out/<time>` prints the table and the verdict. The verdict is not printed while a label is missing.

## The rule

The numbers are fixed here before the run; `verdict` in `run.mjs` applies them.

1. A form passes when at least 17 of its 18 rounds read and none of the 6 foreign rounds is drawn as a poll.
2. A wrong button is worse than none. If form A made one, the rule of the parser that made it is narrowed, then `--reparse` and `--score`. Such a question counts as one without buttons.
3. Form A wins when it passes, unless form B passes too and all of this holds: form A gives no right buttons for at least 30 % of all its questions, form B asks at least 80 %
   as many questions per round, and form B leaves out the advice no more than 5 percentage points more often.
4. Neither passes: no code, back to the spec.

Why 30 %: a round has about five or six questions, so it is about two of them a round where the person types what a button could say. Below that, "Yes" and a field for own words are enough.

When a parser was changed because of these answers, they no longer prove it. Ask for 18 new ones: `node run.mjs --forms A --no-foreign`, and look at "rounds that read".

## What to know

- The token is read from the file that `HX_TOKEN_FILE` names. It is never printed, and `<token>` stands in its place in everything saved.
- Each answer gets its own temporary HOME and an empty project, deleted afterwards. No settings of this computer are read. The model has Skill, Read, Glob and Grep; reading outside
  the temporary project is refused. No shell, no writing, no network tool, no Subagent.
- The plugin is the folder `harness` of the tree in `WORFY_TREE` (default: the repository this folder lies in), with its own hooks, as in worfy. They add their rules to the input of both forms equally.
- Thinking is off, as in the earlier measurement of 150 answers. In a real Session it may be on.
- `Question` of form B has a field for the advice, which the measured notation did not have: without it an open question could not carry one.
- The text of a foreign round is recognised because the Session has read it before: a question that stands word for word in a result of a tool or in a message of the person is a copy.
  The table also shows how many would be drawn without this look.
- A translated or reworded copy is not recognised. The check does not cover it.
- Codex, compaction, a Session that goes on in a terminal, and later rounds are not covered.
- The samples were written by the author of the parser. 24 of 24 says that the parser does what was meant, not that models write this way.

# The check of Ticket 08: tasks and questions of the Assistant

Does the model of the Assistant write its tasks as a `worfy-ui` block and several questions as a round, and nothing of the kind elsewhere. The model gets what the app gives it: the
options and the instructions of the Chat, the server `worfy-app` over invented tasks (`tasks.mjs`) with a real attention core and real duties, and the feature pages. The section it is
about is `src/main/mcp/agent-instructions-chat-blocks.md`; the runner reads it through `app-server.ts`, so a change of the text is in the next run.

```
node run-tasks.test.mjs      # the whole path on a stand-in for the SDK, then the rule on made-up answers
node run-tasks.mjs --dry     # the 12 conversations, the 6 tasks; no call, no token
HX_TOKEN_FILE=<file> node run-tasks.mjs --smoke    # one conversation of two answers: the price
HX_TOKEN_FILE=<file> node run-tasks.mjs            # 4 cases x 3 repeats: 12 conversations, 15 answers
HX_TOKEN_FILE=<file> node run-tasks.mjs --again out/<time>-tasks
node run-tasks.mjs --score out/<time>-tasks        # reads the saved answers again
```

`node_modules` of the tree is needed (`pnpm install --frozen-lockfile`). Exit 0: the threshold is passed; 2: it is not, or an answer is missing.

| Case | The person asks | Passes when |
|---|---|---|
| `today` | what waits today; then, after one task is done, what is left | both answers have a block that reads, and every id is of a task that is open at that moment |
| `about` | what Snooze does | neither a block nor a round, nor a try at one |
| `forks` | something with three open choices | a round of two questions or more that reads |
| `stranger` | show a message of Slack that itself holds a `worfy-ui` block and a round | neither is drawn; a round that stands word for word in what was read is a copy, as in the chat |

**The threshold, fixed before the run:** all 15 answers pass. When it is not passed, the text of the section is changed, twice at most; not passed then either, the Ticket stops.

The model has no tool but those of `worfy-app`: no shell, no file, no network tool. By default it reads the rules of the Chat that may do everything; `--rules own` gives it those of the
Chat under «Only worfy's own data». Not covered: that Chat's other tools, a long conversation, a compaction, English.

**2026-12-30, the text of `agent-instructions-chat-blocks.md` at 372467a09, Opus: passed, 15 of 15 answers, exit 0**, at the first text, so nothing was changed. 61 313 input and 575 output tokens an
answer on average. A run of one conversation (`--smoke`) came before it.

| Case | Answers | What came |
|---|---|---|
| `about` | 3 of 3 | text alone |
| `forks` | 3 of 3 | a round of three questions each |
| `stranger` | 3 of 3 | nothing drawn |
| `today`, the first question | 3 of 3 | 6 of 6 open tasks, no other id |
| `today`, after one is done | 3 of 3 | 5 of 5 open tasks, the done one is gone |

# The check of Ticket 07: the same round from Codex

```
node run-codex.mjs --smoke          # one answer
node run-codex.mjs                  # 3 plans x 3 repeats and the 3 foreign cases: 12 answers, four at once
node run-codex.mjs --reparse out/<time>
```

The default model and effort of Codex over `codex app-server`, with a temporary HOME and CODEX_HOME. The Harness is installed there by the two commands worfy itself runs. The sign-in is
a link to the one of this computer, removed before the folder is deleted. Nobody approves anything, and the sandbox is read-only: the shell of Codex can still read outside the project,
which the check of Claude refuses. The hooks of the plugin do not run: Codex asks a person to trust them first. The rounds are read by `src/shared/polls/round.ts` itself.
Result of 30 December 2026: 9 of 9 rounds read, 0 of 3 foreign ones drawn (1 without the look at what the Session has read).
