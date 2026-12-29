# 194 — Итог «Limits by Epic» видно как кнопку, которая открывает разбивку

Type: task
Status: done 2026-12-01T20:45Z
PR: #2495
Branch: worfy-polish/194
Blocked by: None — can start immediately
Source: слова владельца при приёмке worfy-limits-ledger 14, пункт 2 (2026-12-01, Pass): «все отлично, только добавь
какую-то видимость кликабельности процентов, что можно вообще в это меню попасть, а то не интуитивно».

Кто: агент. Глубина review — `low`.

## Что происходит

- В Work track (Runs → Work track) рядом со списком «Limits by Epic · estimate from tokens» стоит итог недели: крупное
  число (доля недели) и подпись «of the week · cache losses N%». Это кнопка (`SummaryRow.tsx:114`,
  `data-testid="work-track-limits-total"`), щелчок открывает «Where the Limits went» с вкладками Tickets, Roles,
  Rounds, Models, Vendors, Cache losses.
- Выглядит она как соседние KPI-плашки с часами, которые не нажимаются. Отличие появляется только при наведении
  (`work-track.css:143-158`: подчёркивание подписи). Владелец не понял, что туда можно щёлкнуть.

## Что строить

1. Итог с первого взгляда, без наведения, отличается от простых KPI: признак раскрытия рядом с подписью (шеврон ▸/▾
   или «Details ›»), который поворачивается или меняется, пока разбивка открыта; курсор pointer; рамка или фон
   кнопки из токенов темы.
2. Подпись или tooltip называет действие: «Where the Limits went — by Ticket, role, model…» (английский, как весь UI).
3. Открытое состояние видно на самой кнопке (`aria-expanded`, шеврон вниз); второй щелчок закрывает.
4. Когда процента нет («N tokens · not enough data yet»), кнопка выглядит так же и так же открывает разбивку.
5. Светлая и тёмная темы; новых цветов вне токенов темы нет.

## Где в коде

- `src/renderer/work-track/SummaryRow.tsx` — кнопка итога.
- `src/renderer/work-track/work-track.css` — `.w-wt-kpi--button`.
- `src/renderer/work-track/LimitsPanel.tsx` — только если открытое состояние передаётся оттуда.
- Test-ы: component test Work track (`test/unit/work-track-*.test.tsx`).
- `docs/features/` — страница Work track (en и ru): строка о том, как открыть разбивку.

## Готово, когда

- [ ] Сначала красный test: у итога есть видимый признак раскрытия и `aria-expanded`, который меняется по щелчку;
      у KPI часов признака нет.
  - evidence: test-run pass · `pnpm test test/unit/work-track-panel.test.tsx` exit 0 (red before the change: 3 failed) · mac - · 1dcaa666a0ba22b57d5ce59e35e5031b5508bbb0
  - evidence: review pass · PR #2495 · - - · fa1b07aa5156801789e4596c5cd47d05307127d7
- [x] (вручную) Сделай: Runs → Work track, Week, посмотри на итог «Limits by Epic», не наводя мышь →
      Должно быть: видно, что итог нажимается и открывает разбивку; щелчок открывает её, признак меняется.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8
- [ ] Все unit- и contract-test-ы модуля work-track (renderer) зелёные — exit code в «Итог».
  - evidence: test-run pass · `pnpm test` on the 9 work-track unit and contract files exit 0 (133 tests) · mac - · 1dcaa666a0ba22b57d5ce59e35e5031b5508bbb0
  - evidence: gate pass · `gate fast` exit 0 · mac - · 1dcaa666a0ba22b57d5ce59e35e5031b5508bbb0
  - evidence: review pass · PR #2495 · - - · fa1b07aa5156801789e4596c5cd47d05307127d7
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46716820109/job/142897695991 · ci - · fa1b07aa5156801789e4596c5cd47d05307127d7

## Итог

Итог «Limits by Epic» в Work track теперь кнопка в рамке (`--surface-raised`, `--border-strong`, при наведении и в
открытом состоянии рамка `--accent`, открытая — фон `--selected`) со знаком раскрытия `▸` после подписи; пока
«Where the Limits went» открыта, знак `▾` и `aria-expanded="true"`, второй щелчок закрывает панель. Tooltip называет
действие: «Click to open Where the Limits went — by Ticket, role, round, model, Vendor and cache losses.» — и без
процента («not enough data yet», только tokens) тоже. У KPI часов знака и `aria-expanded` нет. Новых цветов нет,
только токены темы, светлая и тёмная.

Проверки (commit 1dcaa666a):
- красный test сначала: `pnpm test test/unit/work-track-panel.test.tsx` — exit 1, 3 failed (новый test и два
  `textContent` с `▸`); после правки — exit 0, 20 passed.
- все unit- и contract-test-ы work-track (`test/unit/work-track-{lanes,summary,status-value}.test.ts`,
  `test/unit/work-track-{panel,view}.test.tsx`, `test/contract/work-track-{ticket-status,github,transcripts,service}.test.ts`)
  — exit 0, 133 passed.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0; gate fast — exit 0, `[gate] green (fast)`.
- мутанты в `SummaryRow.tsx` (второй щелчок не закрывает; знак не меняется; `aria-expanded` всегда false) — каждый
  красный в `work-track-panel.test.tsx`.
- Пункт «вручную» (mac stable) — за владельцем; `ci-ok` на head PR ждёт Orchestrator.
