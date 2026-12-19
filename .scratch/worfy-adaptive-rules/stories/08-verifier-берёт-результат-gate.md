# Code story — worfy-adaptive-rules 08: Verifier не повторяет команду, которую gate уже подтвердил для того же дерева

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Линза «implementer's report» велела Verifier-у запускать каждую команду из `commands` отчёта заново, а рядом он ещё
гонял gate fast. Один и тот же набор test-ов шёл дважды: gate отвечал из кэша по содержимому, команда — заново.
Абзац gate Wave (раздел 3 `epic-wave`) читал только коды выхода gate, а не ответ `bin/verify --json`, в котором уже
есть `current` — совпадение вердикта с деревом сейчас.

- Требование: [Что происходит](../issues/08-verifier-берёт-результат-gate.md#что-происходит)

## 2. Линза: результат gate вместо повторного запуска — только при зелёном и текущем ответе

Code: `harness/agents/reviewer.md:245-256` · key lines: 247, 248, 249, 250, 252

```md
- **Every `exit_code` in `commands`.** Run the command yourself and compare your exit code with the
  reported one. Skip the run only when `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json` in your tree
  answers `"outcome": "green"` and `"current": true`, its `head` is the commit you review,
  `git status --porcelain` prints nothing (`current` covers uncommitted files too), and a step of
  `steps` or `cached` (`step` is `<key>/<package>:<script>`) has the command's package and script and
  the reported exit code (`exit`; `0` in `cached`); a command with other arguments or environment is
  not that step. Then write `<command> — from gate run <run>, not run again`. Any other answer
  (`stale`, `red`, `unverified`, `interrupted`, `none`, `missing`), and you run the command. The
  implementer's report never confirms a command: only the gate's verdict for this tree does.
  Whatever the gate says, you still run each command the gate does not cover, refute the strongest
  sentence, check the Evidence lines (`ref`, `sha`, `needs`), repeat a mutant of `self_check` and
  check each item of `tickets.done_section`.
```

- Что делает: прежнее правило «запусти сам» остаётся по умолчанию; пропуск разрешён, только когда выполнены все
  условия сразу: `outcome` green, `current: true`, `head` — commit под review, дерево чистое, шаг gate с тем же
  пакетом, скриптом и кодом выхода; команда с другими аргументами или окружением — не этот шаг. Любой другой ответ —
  запуск. Самоотчёт Implementer-а подтверждением не считается. Проверки, которые не команды отчёта, перечислены и
  остаются всегда.
- Почему здесь: тикет называет пункт «Every `exit_code` in `commands`» этой линзы; правило «green только с
  `"outcome": "green"` и `"current": true`» взято из `harness/hooks/rules/common.md` (Ticket 13), не пересказано слабее.
  Условие `head` добавлено по брифу («green AND current for the same head»); пакет, код выхода и чистое дерево —
  по замечаниям первого раунда review: шаг gate — по пакету (`harness/hooks/gate.mjs:60`), а `current` считает и
  незакоммиченные файлы.
- Без него: Verifier либо гоняет test-ы второй раз, либо мог бы взять устаревший или прерванный зелёный ответ gate.
- Требование: [Что делаем, пункты 1–2](../issues/08-verifier-берёт-результат-gate.md#что-делаем)
- Риски и пробелы test-ов: test держит слова правила, а не поведение модели; реальный прогон Verifier-а не делался.

## 3. Счёт в ответе Verifier-а

Code: `harness/agents/reviewer.md:220-222` · key lines: 221

```md
- a separate line: what you ran and with what exit code;
- under the lens implementer's report, a line `commands: <claimed> claimed, <from gate> from gate,
  <run again> run again`;
```

- Что делает: ответ Verifier-а называет, сколько команд заявлено, сколько взято из gate и сколько запущено заново.
- Почему здесь: тикет называет формат ответа в `reviewer.md`; строка стоит рядом со строкой «what you ran».
- Без него: отчёт Wave не видит, сколько запусков убрано.
- Требование: [Что делаем, пункт 3](../issues/08-verifier-берёт-результат-gate.md#что-делаем)
- Риски и пробелы test-ов: not recorded.

## 4. Gate Wave читает `bin/verify --json`

Code: `harness/skills/epic-wave/step-3-verification-gate.md:95-108` · key lines: 95, 96, 97, 98, 102

```md
The gate's answer is the JSON of `bin/verify --json` after it, in the same worktree: the gate is
green only with `"outcome": "green"` and `"current": true` (exit `0`). `red` (exit `2`) — red.
A gate exit `3` or `127` (node is not on PATH; neither gate nor verify ran), whatever `bin/verify`
answers after it (a crashed gate shows as `interrupted`), is a broken environment, not broken code:
the verdict is `REJECTED: gate 3 — <the gate's reason line>`. It does not go back to the
implementer and does not use up a round: the ticket leaves the wave as a `blocked` row with that
reason, and a human fixes it.
Any other `interrupted`, `stale`, `unverified` or `missing` is not green: no verdict rests on it and
the ticket is not merged on it; its `outcome` and `reason` go into the verifier's answer. `none` —
the gate does not cover the project: `commands.verify` and its exit code decide.
Without `bin/verify` (an older copy of the plugin) the exit codes decide: green only with `EXIT=0`
**and** the line `[gate] green (fast): …` in the output (exit code 0 without it means `[gate]
nothing ran (…)` or an environment that is unavailable, and that is not a check), `2` red, `3` and
`127` `REJECTED: gate 3 — <line>`, `129`, `130`, `143`, `149` a stopped gate, no verdict.
```

- Что делает: вердикт gate Wave — ответ `bin/verify --json`; `interrupted` и `stale` не зелёные. Любой exit 3 или
  127 самого gate — и падение gate, которое `bin/verify` показывает как `interrupted`, — по-прежнему
  `REJECTED: gate 3`, строка `blocked`, без раунда, как в линзе `reviewer.md`. Коды выхода остались одной фразой для
  копии плагина без `bin/verify`. В блоке команд Verifier-а после gate стоит строка `bin/verify --json`.
- Почему здесь: тикет называет абзац кодов этого файла и запуск gate. Падение gate — exit 3 и снятый вердикт:
  `harness/hooks/gate.mjs`, обработчик ошибки в конце файла.
- Без него: Verifier мог счесть зелёным exit 0 gate, чей вердикт уже не про текущее дерево.
- Требование: [Что делаем, пункт 4](../issues/08-verifier-берёт-результат-gate.md#что-делаем)
- Риски и пробелы test-ов: `unverified` при exit 0 gate (окружение недоступно) — не зелёный, но отдельного пути
  «окружение» для него абзац не задаёт.

## 5. Contract test: каждое условие — в своём предложении

Code: `harness/bin/tests/agents-text.test.sh:1010-1017` · key lines: 1010, 1012, 1013, 1014

```sh
lens_sentence() { section "$REPORT_LENS" | tr '\n' ' ' | tr -s ' ' | START="$1" perl -ne 'print $1 if /(\Q$ENV{START}\E.*?\.)(?: |$)/'; }
SKIP="$(lens_sentence 'Skip the run only when')"
for p in '`"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json` in your tree' '`"outcome": "green"`' '`"current": true`' \
    'its `head` is the commit you review' '`git status --porcelain` prints nothing (`current` covers uncommitted files too)' \
    'a step of `steps` or `cached` (`step` is `<key>/<package>:<script>`)' 'has the command'"'"'s package and script' \
    'and the reported exit code (`exit`; `0` in `cached`)' 'a command with other arguments or environment is not that step'; do
    if in_text "$SKIP" "$p"; then ok "reviewer, gate result instead of a run: '$p'"; else bad "reviewer, gate result instead of a run: no '$p' in [$SKIP]"; fi
done
```

- Что делает: ищет каждое условие пропуска внутри того самого предложения, а не где-нибудь в линзе; так же проверены
  список «любой другой ответ» и список «всегда». Вся линза по-прежнему сверяется предложение за предложением, а
  абзац gate в `epic-wave-ship-ticket.test.sh` — целиком: только эти предложения и в этом порядке.
- Почему здесь: тикет называет `agents-text.test.sh` для критериев 1–3; критерий 4 — в `epic-wave-ship-ticket.test.sh`.
- Без него: условие `current: true` можно убрать, и ни один test не покраснеет.
- Требование: [Готово, когда](../issues/08-verifier-берёт-результат-gate.md#готово-когда)
- Риски и пробелы test-ов: not recorded.

## 6. Как проверено

- `agents-text.test.sh` — exit 0 (757 проверок); `epic-wave-ship-ticket.test.sh` — exit 0 (828).
- 12 mutant-ов первого раунда в копии всей папки `harness/`: убраны `current: true`, `outcome: green`, `head`, тот же
  скрипт, `stale` в списке, «never confirms», пункт `done_section`, строка счёта (в `reviewer.md`); `current: true`,
  `interrupted`, `stale`, строка `bin/verify` (в `step-3-verification-gate.md`) — каждый exit 1.
- 9 mutant-ов раунда rework: только скрипт без пакета, другие аргументы разрешены, нет сверки кода выхода, нет
  чистого дерева, нет `current: true` (в `reviewer.md`); падение gate не ведёт в `gate 3`, `gate 3` тратит раунд,
  добавлено предложение «A `stale` green counts as green when `head` matches.», нет `current: true` (в step-3) —
  каждый exit 1.
- `review-depth`, `verify`, `gate-verdict`, `start-context`, `hook-cost`, `skill-blocks`, `plugin-neutral` — exit 0.
- `pnpm lint`, `pnpm typecheck`, `check-personal` — exit 0. Gate fast не запускался (запрет брифа).

## Проверить себя

1. `bin/verify --json` отвечает `"outcome": "green"`, `"current": false`. Запускает ли Verifier `pnpm lint` из отчёта?
   Ответ: да — пропуск только при `current: true`; любой другой ответ значит запуск.
   Строки: `harness/agents/reviewer.md:246-252`
2. Gate зелёный и текущий, шаг `test` пакета `.` есть в `steps`, а в отчёте — `pnpm test -- test/unit/x.test.ts`. Что
   делает Verifier?
   Ответ: запускает её сам — команда с другими аргументами не тот шаг gate.
   Строки: `harness/agents/reviewer.md:249-251`
3. Gate упал с exit 3, и `bin/verify` после него отвечает `interrupted`. Какой вердикт и тратит ли это раунд rework?
   Ответ: `REJECTED: gate 3 — …`, строка `blocked`, раунд не тратится — это сломанное окружение, не код.
   Строки: `harness/skills/epic-wave/step-3-verification-gate.md:97-101`
