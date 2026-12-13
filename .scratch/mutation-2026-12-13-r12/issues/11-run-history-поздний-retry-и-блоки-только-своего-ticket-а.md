# 11 — Run history: поздний «Retry» не заменяет другой Run, в Overview блоки только своего Ticket-а

Type: task
Status: claimed 2026-12-13T12:32Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S23-M8 и S23-M9

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `171ecb27b` панель деталей Run history (`src/renderer/flight-recorder/DetailPanel.tsx`) не проверяет ни один
test напрямую: её рисуют `test/unit/flight-recorder-detail.test.tsx` и `flight-recorder-view.test.tsx` через
`RunHistoryView`, и все 7 mutant-ов файла пережили оба (spec.md, «Заметки прогонов»). Две находки MED.

- Поздний «Retry». Кнопка «Retry» (GitHub не ответил) зовёт `retryGithub` (`:113`): `runs.retry` в main, и ответ
  заменяет вид, только если экран всё ещё показывает тот же Run (`shown.projectId === projectId && shown.run === run`,
  `:127`). Выживший mutant S23-M8: условие → `true`. Медленный «Retry» Run-а A заменяет на экране Run B, если человек
  уже перешёл на Run B: человек смотрит на Run B, а видит timeline Run-а A под его именем. Test-ы «Retry» (`:338`)
  остаются на одном Run-е.
- Блоки Ticket-а. Overview span-а (`Overview`, `:214`) Ticket-а показывает строки «Block» — когда и почему Ticket
  стоял: `view.timeline.blocks`, отфильтрованные по Ticket-у span-а (`block.ticket === span.links.ticket`, `:222`;
  строки — `:269`–`:271`). Выживший mutant S23-M9: условие → `true`. Overview Ticket-а показывает причины блокировки
  всех Ticket-ов Run-а. Ни один test не выбирает span Ticket-а в Run-е с блоками двух Ticket-ов.

## Что делаем

Добавить test-ы в `test/unit/flight-recorder-detail.test.tsx`. Проверка — через то, что видит и нажимает человек:
кнопка «Retry», выбор Run-а в поле «Run» (`run-history-choose`), строки timeline и поле «Block» панели.

1. S23-M8, в блоке ««GitHub did not answer» and «Retry»» (`:338`), по образцу `:339` и `:513`:
   `show(withoutGithub(), …, { more: [{ item: TWO_WAVES_ITEM, view: twoWaves() }], retry: () => held.promise })`
   (`show`, `:102`; `deferred`, `:110`; `withoutGithub`, `:62`; `twoWaves`, `:36`). Клик «Retry» в notice; выбор Run-а
   `TWO_WAVES` в поле «Run» (`fireEvent.change` на `run-history-choose`); затем `held.answer({ ok: true, value: NIGHT })`.
   Экран показывает Run `TWO_WAVES`: строка его Ticket-а есть (`rowOf`, `:122`, как `:521`), строк, которые есть
   только у `NIGHT`, нет. С mutant-ом на экране timeline `NIGHT`.
2. S23-M9, в блоке «the detail panel» (`:140`): вид Run-а с `timeline.blocks` двух Ticket-ов — `03` с причиной `A` и
   `05` с причиной `B` (остальные поля блока — по схеме `runViewSchema`); выбран span Ticket-а 03 (`select`, `:118`);
   поля «Block» панели (`run-history-detail-block`) содержат `A` и не содержат `B`. С mutant-ом там обе причины.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/flight-recorder-detail.test.tsx`: с mutant-ом «`shown.projectId === projectId &&
      shown.run === run` → `true`» (`src/renderer/flight-recorder/DetailPanel.tsx:127`) красный, без mutant-а — зелёный.
- [ ] Новый test там же: с mutant-ом «`block.ticket === span.links.ticket` → `true`»
      (`src/renderer/flight-recorder/DetailPanel.tsx:222`) красный, без mutant-а — зелёный.
- [ ] Для каждого из двух mutant-ов исполнитель ставит его в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/unit/flight-recorder-detail.test.tsx`), снимает mutant
      (`git checkout -- src/renderer/flight-recorder/DetailPanel.tsx`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/flight-recorder-detail.test.tsx` — критерии 1 и 2 (extend: блоки ««GitHub did not answer» and «Retry»», `:338`, и «the detail panel», `:140`; образцы `:339` и `:513`)

## Где в коде

- `src/renderer/flight-recorder/DetailPanel.tsx` — `retryGithub` (`:113`, проверка Run-а на `:127`), `Overview` (`:214`, фильтр блоков на `:222`, строки «Block» на `:269`–`:271`).
- `src/renderer/flight-recorder/RunHistoryView.tsx` — поле «Run» (`run-history-choose`, `:89`).
- `test/unit/flight-recorder-detail.test.tsx` — `twoWaves` (`:36`), `withoutGithub` (`:62`), `fakeMain` (`:78`, `more` и `retry` на `:72`–`:73`), `show` (`:102`), `deferred` (`:110`), `select` (`:118`), `rowOf` (`:122`), test смены Run-а (`:513`).
