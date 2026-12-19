# Code story — worfy-adaptive-rules 08: Verifier не повторяет команду, которую gate уже подтвердил для того же дерева

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

Линза «implementer's report» велела Verifier-у запускать каждую команду из `commands` отчёта заново, а рядом он ещё
гонял gate fast. Один и тот же набор test-ов шёл дважды: gate отвечал из кэша по содержимому, команда — заново.
Абзац gate Wave (раздел 3 `epic-wave`) читал только коды выхода gate, а не ответ `bin/verify --json`, в котором уже
есть `current` — совпадение вердикта с деревом сейчас.

- Требование: [Что происходит](../issues/08-verifier-берёт-результат-gate.md#что-происходит)

## 2. Линза: результат gate вместо повторного запуска — только при зелёном и текущем ответе

Code: `harness/agents/reviewer.md:245-254` · key lines: 246, 247, 248, 250, 251

```md
- **Every `exit_code` in `commands`.** Run the command yourself and compare your exit code with the
  reported one. Skip the run only when `"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json` in your tree
  answers `"outcome": "green"` and `"current": true`, its `head` is the commit you review, and a step
  with the command's script is in `steps` (`script`) or `cached` (`step` ends in `:<script>`); then
  write `<command> — from gate run <run>, not run again`. Any other answer (`stale`, `red`,
  `unverified`, `interrupted`, `none`, `missing`), and you run the command. The implementer's report
  never confirms a command: only the gate's verdict for this tree does. Whatever the gate says, you
  still run each command the gate does not cover, refute the strongest sentence, check the Evidence
  lines (`ref`, `sha`, `needs`), repeat a mutant of `self_check` and check each item of
  `tickets.done_section`.
```

- Что делает: прежнее правило «запусти сам» остаётся по умолчанию; пропуск разрешён только при четырёх условиях
  сразу: `outcome` green, `current: true`, `head` — commit под review, шаг с тем же скриптом в `steps` или `cached`.
  Любой другой ответ — запуск. Самоотчёт Implementer-а подтверждением не считается. Проверки, которые не команды
  отчёта, перечислены и остаются всегда.
- Почему здесь: тикет называет пункт «Every `exit_code` in `commands`» этой линзы; правило «green только с
  `"outcome": "green"` и `"current": true`» взято из `harness/hooks/rules/common.md` (Ticket 13), не пересказано слабее.
  Условие `head` добавлено по брифу («green AND current for the same head»).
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

Code: `harness/skills/epic-wave/step-3-verification-gate.md:95-107` · key lines: 95, 96, 97, 101, 104

```md
The gate's answer is the JSON of `bin/verify --json` after it, in the same worktree: the gate is
green only with `"outcome": "green"` and `"current": true` (exit `0`). `red` (exit `2`) — red.
`interrupted`, `stale`, `unverified`, `missing` — not green: no verdict rests on them and the ticket
is not merged on them; their `outcome` and `reason` go into the verifier's answer. `unverified`
whose `reason` names a project that is not registered, the registry or the resolver, and exit `127`
(node is not on PATH; neither gate nor verify ran) are a broken environment, not broken code: the
verdict is `REJECTED: gate 3 — <reason>`. It does not go back to the implementer and does not use
up a round: the ticket leaves the wave as a `blocked` row with that reason, and a human fixes it.
`none` — the gate does not cover the project: `commands.verify` and its exit code decide.
Without `bin/verify` (an older copy of the plugin) the exit codes decide: green only with `EXIT=0`
**and** the line `[gate] green (fast): …` in the output (exit code 0 without it means `[gate]
nothing ran (…)` or an environment that is unavailable, and that is not a check), `2` red, `3` and
`127` `REJECTED: gate 3 — <line>`, `129`, `130`, `143`, `149` a stopped gate, no verdict.
```

- Что делает: вердикт gate Wave — ответ `bin/verify --json`; `interrupted` и `stale` не зелёные. Сломанное окружение
  по-прежнему `REJECTED: gate 3` и строка `blocked`, без раунда. Коды выхода остались одной фразой для копии плагина
  без `bin/verify`. В блоке команд Verifier-а после gate стоит строка `bin/verify --json`.
- Почему здесь: тикет называет абзац кодов этого файла и запуск gate; разделение `unverified` по `reason` — как в
  `harness/skills/ship-ticket/step-6-gate-codes.md`.
- Без него: Verifier мог счесть зелёным exit 0 gate, чей вердикт уже не про текущее дерево.
- Требование: [Что делаем, пункт 4](../issues/08-verifier-берёт-результат-gate.md#что-делаем)
- Риски и пробелы test-ов: `unverified` с другой причиной (окружение недоступно) — не зелёный, но отдельного пути
  «окружение» для него абзац не задаёт.

## 5. Contract test: каждое условие — в своём предложении

Code: `harness/bin/tests/agents-text.test.sh:1009-1015` · key lines: 1009, 1011, 1012

```sh
lens_sentence() { section "$REPORT_LENS" | tr '\n' ' ' | tr -s ' ' | START="$1" perl -ne 'print $1 if /(\Q$ENV{START}\E.*?\.)(?: |$)/'; }
SKIP="$(lens_sentence 'Skip the run only when')"
for p in '`"${CLAUDE_PLUGIN_ROOT}/bin/verify" --json` in your tree' '`"outcome": "green"`' '`"current": true`' \
    'its `head` is the commit you review' 'a step with the command'"'"'s script is in `steps` (`script`) or `cached` (`step` ends in `:<script>`)' \
    'then write `<command> — from gate run <run>, not run again`'; do
    if in_text "$SKIP" "$p"; then ok "reviewer, gate result instead of a run: '$p'"; else bad "reviewer, gate result instead of a run: no '$p' in [$SKIP]"; fi
done
```

- Что делает: ищет каждое условие пропуска внутри того самого предложения, а не где-нибудь в линзе; так же проверены
  список «любой другой ответ» и список «всегда». Вся линза по-прежнему сверяется предложение за предложением.
- Почему здесь: тикет называет `agents-text.test.sh` для критериев 1–3; критерий 4 — в `epic-wave-ship-ticket.test.sh`.
- Без него: условие `current: true` можно убрать, и ни один test не покраснеет.
- Требование: [Готово, когда](../issues/08-verifier-берёт-результат-gate.md#готово-когда)
- Риски и пробелы test-ов: not recorded.

## 6. Как проверено

- `agents-text.test.sh` — exit 0 (753 проверки); `epic-wave-ship-ticket.test.sh` — exit 0 (830).
- 12 mutant-ов в копии всей папки `harness/`: убраны `current: true`, `outcome: green`, `head`, тот же скрипт, `stale`
  в списке, «never confirms», пункт `done_section`, строка счёта (в `reviewer.md`); `current: true`, `interrupted`,
  `stale`, строка `bin/verify` (в `step-3-verification-gate.md`) — каждый exit 1.
- `review-depth`, `verify`, `gate-verdict`, `start-context`, `hook-cost`, `skill-blocks`, `plugin-neutral` — exit 0.
- `pnpm lint`, `pnpm typecheck`, `check-personal` — exit 0. Gate fast не запускался (запрет брифа).

## Проверить себя

1. `bin/verify --json` отвечает `"outcome": "green"`, `"current": false`. Запускает ли Verifier `pnpm lint` из отчёта?
   Ответ: да — пропуск только при `current: true`; любой другой ответ значит запуск.
   Строки: `harness/agents/reviewer.md:246-250`
2. Gate зелёный и текущий, но в отчёте есть `bash harness/bin/tests/x.test.sh`, которого нет в `steps`. Что делает
   Verifier?
   Ответ: запускает её сам — команду, которую gate не покрывает, Verifier запускает всегда.
   Строки: `harness/agents/reviewer.md:251-252`
3. Gate Wave дал `interrupted`. Можно ли влить тикет на этом ответе?
   Ответ: не зелёный, вердикта на нём нет и merge не будет; `outcome` и `reason` идут в ответ Verifier-а.
   Строки: `harness/skills/epic-wave/step-3-verification-gate.md:97-98`
