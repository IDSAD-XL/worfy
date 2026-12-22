# 16 — `epic-status <epic>` отказывает без папки Ticket-ов и на диапазон в `Blocked by`

Type: task
Status: claimed 2026-12-22T03:29Z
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
- [ ] Test: `preflight --epic some-epic` без папки Ticket-ов — BLOCKED.
- [ ] Test: `Blocked by: 02-05` — `blockedParsed: false` в `--json`.
- [ ] Прежние случаи — без правки ожиданий, кроме `epic-status.test.sh:246`, если он проверял именованный Epic (названо
      в PR); gate fast зелёный.

## Тесты

- `harness/bin/tests/epic-status.test.sh` — пункты 1, 3 (extend; `:246`, `:62-64`).
- `harness/bin/tests/preflight.test.sh` — пункт 2 (extend, рядом с `:103-105`).

## Где в коде

- `harness/bin/epic-status` — папка Ticket-ов, разбор `Blocked by`
- `harness/bin/tests/epic-status.test.sh`, `harness/bin/tests/preflight.test.sh` — test-ы
