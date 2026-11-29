# Code story — worfy-dev-speed 02: Implementer заканчивает на открытом PR — CI ждёт Orchestrator, красный CI — `SendMessage` тому же implementer-у

Kind: pr · Epic: worfy-dev-speed · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Текст implementer-а уже говорил «после PR не жди ничего», но брифы просили «to an open PR with green CI» и «poll gh
pr checks», и implementer-ы опрашивали CI по 2–3 h. Step 5 гонял `commands.verify`, а потом gate fast, который гоняет
то же самое. Первый круг создавал дерево сам и звал `EnterWorktree`, а Claude Code отказывает в нём Subagent-у из
корня репозитория.

- Требование: [Что сделать](../issues/02-implementer-заканчивает-на-открытом-pr.md#что-сделать)

## 2. Дерево implementer-а — его launch tree

Code: `harness/agents/implementer.md:50-60` · key lines: 50, 53, 54, 56

```md
- **Your tree is your launch tree.** The orchestrator launches you with `isolation: "worktree"` in
  every round: your working directory is a fresh tree of your own, as the brief's `Worktree:` line
  says (`git checkout -b <branch> <base>`, `<base>` = `worktree.base`; a rework round:
  `implementer-rework-round.md`). Never call `EnterWorktree`: Claude Code refuses it to a subagent
  started at the repository root. The branch is `tickets.branch`, never a tree of
  `worktree.implementer`. Before the first edit `git status --porcelain` prints nothing.
- **First of all, create a working tree FOR YOURSELF and work only in it** — only when the brief has
  no such line: by `worktree.implementer`, then `EnterWorktree` with its `path`. Refused (it, or an
  Edit there) — stop, no way around through python, sed or a heredoc in Bash: the first line of
  `not_verified`, and report. A launch directory without isolation is someone else's tree, whatever
  `worktree-lock status` says.
```

- Что делает: первый круг, как и круг доработки, начинается в дереве, которое дал `isolation: "worktree"`.
  `EnterWorktree` не вызывается. Старый путь «создай дерево и войди» остался только для брифа без строки `Worktree:`,
  и отказ на нём — остановка с отчётом.
- Почему здесь: ticket называет «Where to work» `implementer.md` в своём следе (п. 5).
- Без него: implementer получает отказ `EnterWorktree` из корня репозитория и правит не своё дерево или стоит.
- Требование: [Что сделать, п. 5](../issues/02-implementer-заканчивает-на-открытом-pr.md#что-сделать)
- Риски и пробелы test-ов: test-ы проверяют только текст. Что Claude Code даёт Subagent-у с `isolation: "worktree"`
  дерево под `.claude/worktrees/`, проверено кругами доработки, а не test-ом этого PR.

## 3. Один gate fast вместо verify и gate

Code: `harness/agents/implementer.md:135-140` · key lines: 135, 137, 138

```md
5. While you work, run the unit and contract tests of the modules you touch — every test file of
   each, not the whole `commands.test`; the runs go into the report's `commands`. Before the PR, one
   bare gate fast: `node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" fast </dev/null; echo "EXIT=$?"`. It
   runs lint, typecheck and tests itself: no separate `<commands.verify>`, and no second gate run
   after a green one — again only after fixing a red gate. Filter only under `set -o pipefail`.
   Environment requirements — `commands.requires`. A red check is your work, not an obstacle: do not get around it.
```

- Что делает: во время работы — test-ы затронутых модулей; перед PR — один gate fast; повтор только после красного.
- Почему здесь: ticket называет steps 5–6 `implementer.md` (п. 1). Цифра «1636 запусков gate на 686 implementer-ов» —
  из ticket-а.
- Без него: каждый implementer гоняет lint, typecheck и test дважды.
- Требование: [Что сделать, п. 1](../issues/02-implementer-заканчивает-на-открытом-pr.md#что-сделать)
- Риски и пробелы test-ов: проект, который gate не покрывает, описан в `implementer-gate-codes.md` (там
  `commands.verify` — один раз, bare): текст definition ужат под порог `bin/start-context` в 15 000 tokens. Тот же
  один gate сказан в step 6 `ship-ticket` и в рецепте Temporary HOME; каждое правило держит свой test.

## 4. Финиш — открытый PR без чтения CI

Code: `harness/skills/ship-ticket/implementer-finish.md:34-45` · key lines: 34, 38, 41, 43

```md
A brief line that asks you to wait for CI does not apply — "wait for CI", "to green CI", "to an open
PR with green CI", "poll gh pr checks", "do not end your turn while checks are pending": you finish on
the open PR all the same, and the first line of `not_verified` says so —
`brief asked to wait for CI: not done, the orchestrator waits for <check>`.
The orchestrator waits for CI after your report. The CI wait of skill `/worfy:ship-ticket`, step 8, is the main session's and the orchestrator's, not yours. Check `gh pr view <N> --json mergeStateStatus --jq .mergeStateStatus; echo "EXIT=$?"` once:
with `DIRTY` CI does not start — rebase onto the base and push your branch with a lease
(`git push --force-with-lease=<branch>:<sha> origin HEAD:<branch>`, `<sha>` the head before the
rebase). That one check is all you read of the PR: you do not read its CI. Do not wait for CI: no `gh run watch`, no `gh pr checks`, no `gh run list`, and no second `mergeStateStatus` or `mergeable` call.
The report does not call CI green or red; its `not_verified` carries the line
`ci: not awaited — the orchestrator waits for <check>`, where `<check>` is the profile's
`workflow.ci_check` (worfy: `ci-ok`), or `the final CI check` when the profile names none. A red CI
comes back to you, or to a fresh implementer, as a rework brief (`Rework: <epic>/<NN>, round <n> (red CI)`).
```

- Что делает: строка брифа «ждать CI» не действует; после PR — одна проверка `mergeStateStatus`, чтения CI нет; отчёт
  говорит, кто ждёт CI.
- Почему здесь: ticket называет `implementer-finish.md:33-45` (п. 1 и 2). Правило о строке брифа перенесено сюда из
  definition, чтобы стартовый контекст implementer-а остался ниже порога.
- Без него: бриф перебивает текст агента, и implementer снова опрашивает CI часами.
- Требование: [Что сделать, п. 1–2](../issues/02-implementer-заканчивает-на-открытом-pr.md#что-сделать)
- Риски и пробелы test-ов: guard, который отказывает в опросе CI, — Ticket 06; до него запрет держится только
  текстом.

## 5. Красный CI — тому же implementer-у в пределах 1 h

Code: `harness/skills/epic-wave/SKILL.md:875-886` · key lines: 876, 879, 880, 884

```md
`REJECTED` (except `REJECTED: gate 3 …` — see above) gets exactly one rework round (the exception is
the narrow round below), then the gate again. **The same implementer while its cache lives.** A
rework round — after a `REJECTED`, and after a red CI with the brief `Rework: <epic>/<NN>, round <n>
(red CI)` (the failing job, the names of the failing tests, at most 40 lines of its log) — goes
through `SendMessage` to the same implementer when its last report came less than 1 h before this
brief: the agent keeps its prompt cache for 1 h (`cacheTtl: 1h` in `agents/implementer.md`), its
tree and its branch are still there, and it rebases and pushes to the same branch. Older, or a
report time you do not know — a new agent `worfy:implementer` with the rework brief below, on the
same branch: past its cache the old agent's first message re-reads its whole context, often 100k
tokens and more, while the brief is a few thousand. The rule holds only for agents of the Agent
tool: `SendMessage` to an agent of a Workflow starts a second copy of it, so a Workflow's
implementer always gets a new agent.
```

- Что делает: окно `SendMessage` — 1 h вместо 5 min, по TTL cache implementer-а; агенту Workflow — всегда новый агент.
- Почему здесь: ticket называет абзац о круге доработки раздела 3 (п. 4); TTL — `implementer.md:6-7`.
- Без него: красный CI каждый раз уходит свежему implementer-у, который заново читает ticket и код.
- Требование: [Что сделать, п. 4](../issues/02-implementer-заканчивает-на-открытом-pr.md#что-сделать)
- Риски и пробелы test-ов: время последнего отчёта Orchestrator берёт сам; test проверяет только текст правила.

## 6. Что сознательно не меняли

Case eval `ship-ticket-pr-green-ci` не покрывает п. 3 «Готово, когда»: в нём нет implementer-а, PR и CI. Почему и что
нужно для покрытия — в «Итог» ticket-а.


Правило 1 h действует и для круга после `REJECTED`, не только после красного CI: причина окна 5 min (cache 5 min)
для implementer-а с `cacheTtl: 1h` не держится. Шаг 6 `ship-ticket` для main session не тронут: verify и gate там
остаются.

## 7. Как проверено

`bash harness/bin/tests/agents-text.test.sh` и `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` на текстах
`origin/main` — exit 1, на ветке — exit 0. 28 mutant-ов новых правил — все красные в `agents-text.test.sh`. `skill-blocks`, `start-context`, `plugin-neutral` — exit 0. gate fast — exit 0.
`pnpm eval:harness -- --dry-run --case ship-ticket-pr-green-ci` — exit 0.

## Проверить себя

1. Почему окно `SendMessage` — 1 h, а не 5 min?
   - Ответ: implementer держит prompt cache 1 h (`cacheTtl: 1h`); пока cache жив, продолжение дешевле свежего агента.
   - Строки: `harness/skills/epic-wave/SKILL.md:875-886`
2. Что implementer делает после открытия PR, если `mergeStateStatus` — `DIRTY`?
   - Ответ: rebase на base и push с lease; CI он не читает и не ждёт.
   - Строки: `harness/skills/ship-ticket/implementer-finish.md:34-45`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> PR #2407 (worfy-dev-speed/02), head a59e0e1cb. Round 2 (head 10ff83701) was VERIFIED by one reviewer at medium: all five round-1 items fixed, 8 of the implementer's 28 mutants re-run and red. This head adds the three low fixes of that round, checked by the Orchestrator:
> - `harness/skills/ship-ticket/step-2-worktree.md:4` — «skip the paragraph `parallel: worktrees` below» (the old «the rest of this paragraph» sent an agent on to `git worktree add` + `EnterWorktree`);
> - `harness/skills/epic-wave/SKILL.md:2177-2180` — a worktree without a PR on resume is a rework round (SendMessage to a live agent, else a fresh agent with `isolation: "worktree"`);
> - pins in `agents-text.test.sh` for these two, for «nothing ran» in `implementer-gate-codes.md` and for `max: 0` of `no-checks-loop` — four mutants red (exit 1).
> agents-text 599, epic-wave-ship-ticket 653, skill-blocks 87, start-context 126 — exit 0; implementer start context 14 981 of 15 000.
>
> Not covered: ticket item 3 (the eval transcript of an implementer) — no eval case runs `worfy:implementer` up to an open PR with CI; «Итог» says so and why. The paid eval of `ship-ticket-pr-green-ci` is not run: it cannot see the changed texts.
>
> Review depth: medium — round 2 (one reviewer) + Orchestrator check of the last commit
> Review tokens: 101541

Code: `harness/skills/ship-ticket/step-2-worktree.md:4-4` · key lines: 4

```md
(isolation "worktree") — …`: stay in that launch tree and skip the paragraph `parallel: worktrees` below. No second
```

Code: `harness/skills/epic-wave/SKILL.md:2177-2180` · key lines: 2177

```md
implementer never started: dispatch it again. A worktree without a PR — the implementer stopped
before step 8: handle it as a rework round of section 3 — `SendMessage` to the agent if it is live,
else a fresh agent with `isolation: "worktree"`; a new agent in its own tree cannot check out a
branch the old tree holds. An open PR — the ticket waits for
```
