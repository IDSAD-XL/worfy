# 16 — `epic-status <epic>` отказывает без папки Ticket-ов и на диапазон в `Blocked by`

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-16
Blocked by: —
Source: [spec.md](../spec.md), раздел «Bin-ы Harness», находки harness-bin-1, workflow-5

Кто: агент. Глубина review — `low`. Важность: LOW (harness-bin-1 понижена перекрёстной проверкой с MED; workflow-5 —
LOW, перечитана).

## Что происходит

- `harness/bin/epic-status:874-877` — `if (!isDir(scratch)) { out(B(\`outside tickets (no ${scratch})\`) + "\n");
  finish(0) }` стоит до ветки с именем Epic-а (`:878`). `harness/bin/preflight:793-795` берёт exit 0 и строку как ответ
  и говорит GO для Epic-а, папки Ticket-ов которого нет.
- `epic-status:441` — `const d = /^[0-9]+/.exec(tok); if (d) bn.push(String(Number(d[0])))`: `Blocked by: 02-05`
  читается как `[2]`, разбор считается удачным, 03–05 молча теряются. Комментарий `:435` сам говорит: тихий неверный
  ответ хуже отказа.

## Что делаем

1. С именем Epic-а и без папки Ticket-ов — exit 1 и сообщение; без имени — как сейчас, exit 0.
2. Токен вида `NN-MM` в `Blocked by` — не разобран (`blockedParsed: false`), как прочий непонятный текст.

## Готово, когда

- [ ] Test: `epic-status some-epic` без папки Ticket-ов — exit 1; `epic-status` без аргумента — exit 0, как сейчас.
  - evidence: test-run pass · `bash harness/bin/tests/epic-status.test.sh` exit 0 · mac - · d1d414111b0d19f587e5c470b54a3b8132922f85
  - evidence: review pass · PR #3239 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: `preflight --epic some-epic` без папки Ticket-ов — BLOCKED.
  - evidence: test-run pass · `bash harness/bin/tests/preflight.test.sh` exit 0 · mac - · d1d414111b0d19f587e5c470b54a3b8132922f85
  - evidence: review pass · PR #3239 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: `Blocked by: 02-05` — `blockedParsed: false` в `--json`.
  - evidence: test-run pass · `bash harness/bin/tests/epic-status.test.sh` exit 0 · mac - · d1d414111b0d19f587e5c470b54a3b8132922f85
  - evidence: review pass · PR #3239 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Прежние случаи — без правки ожиданий, кроме `epic-status.test.sh:246`, если он проверял именованный Epic (названо
      в PR); gate fast зелёный.

## Тесты

- `harness/bin/tests/epic-status.test.sh` — пункты 1, 3 (extend; `:246`, `:62-64`).
- `harness/bin/tests/preflight.test.sh` — пункт 2 (extend, рядом с `:103-105`).

## Где в коде

- `harness/bin/epic-status` — папка Ticket-ов, разбор `Blocked by`
- `harness/bin/tests/epic-status.test.sh`, `harness/bin/tests/preflight.test.sh` — test-ы

## Итог

- `epic-status <epic>` без папки Ticket-ов — exit 1 и `no epic "<epic>": no tickets folder <путь>`; без имени — exit 0, как
  раньше. `preflight --epic` поэтому отвечает BLOCKED, сам `preflight` не менялся.
- `Blocked by` с диапазоном (`02-05`, через тире, внутри списка, с пояснением в скобках) — `blockedParsed: false`. Номер со slug-ом
  (`02-two-phase`) и с пояснением (`02 — 2 moves`) читается, как раньше.
- Кто читает `epic-status`: приложение worfy, `epic-board`, `wave-brief`, `land` и hook-и берут `--json`, у него без папки
  Ticket-ов прежний пустой ответ и exit 0. Код выхода запуска с именем Epic-а решает только в `preflight`.
- Прежние ожидания test-ов не менялись: `epic-status.test.sh:246` проверял запуск без имени Epic-а.
- По решению Orchestrator-а добавлено сверх «Где в коде»: `harness/bin/TICKETS.md`, «Blocked by» — диапазон не разбирается, номера
  пишут по одному; `ship-ticket/SKILL.md`, шаг 2 — проект без Ticket-ов запускает `preflight` без `--epic`. Текст шага 2 держит
  `epic-wave-ship-ticket.test.sh`.
- gate fast локально не запускался (решение Orchestrator-а): полный набор — `ci-ok`.
