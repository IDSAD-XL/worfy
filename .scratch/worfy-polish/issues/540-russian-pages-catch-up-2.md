# 540: Русские страницы документации догоняют английские, второй раз

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: чтение русских страниц 2026-12-28, head `17d054100`: 36 мест

Кто: агент. Глубина review — `low`: только документы. Номера строк — по этому head, пути от `docs/features/`.

## Что видит человек

Русская страница говорит то же, что английская и что стоит на экране. Сейчас `ru/app-shell.md` говорит, что в Research «ответить пока ни на что нельзя», а экран ответов уже есть; `ru/assistant.md` описывает старый вид Summary.

## Что делаем

1. **Отставшие места** (27): `assistant.md`, `app-shell.md`, `autopilot.md`, `autopilot-faults.md`, `projects.md`, `vendors.md`, `workflow.md`, `changes.md`, `notifications.md`, `masking.md`, `harness.md`, `storage-and-diagnostics.md`. Каждый текст сверить с английской страницей и
   словами экрана в `src/`.
2. **Термины, которые глоссарий держит на английском** (6): Ticket, Epic, Wave, chip, badge, run вместо перевода.
3. **Непонятный русский** (3): «стенное время», «по стенным часам», «по настенным часам».
4. **Прочитать до конца** рядом с английскими: `projects`, `sessions`, `canvas`, `assistant`, `schedules`, `autopilot`, `acceptance`.
5. Commit в заголовке каждой изменённой страницы. `src/` и `harness/` не меняются.

## Готово, когда

- [ ] Каждая русская страница говорит то, что английская в главной ветке: `node scripts/feature-docs-lag.mjs` не называет ни одной.
  - evidence: test-run pass · `node scripts/feature-docs-lag.mjs` exit 0, 0 behind, on the squash of this branch over main · mac - · b03f2b823555f9ba3fbc0d5e660ea571101b1470
  - evidence: review pass · PR #3605 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] `node scripts/check-feature-docs.mjs`, `node scripts/check-personal.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs`, `node scripts/check-personal.mjs` exit 0 · mac - · b03f2b823555f9ba3fbc0d5e660ea571101b1470
  - evidence: review pass · PR #3605 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] Семь страниц пункта 4 прочитаны от первой строки до последней.
  - evidence: commit pass · docs: carry over what the English pages gained up to batch 60, and read seven pages whole · - - · b03f2b823555f9ba3fbc0d5e660ea571101b1470
  - evidence: review pass · PR #3605 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Где в коде

- `docs/features/ru/`

## Итог

Русские страницы догнали английские по состоянию главной ветки `99930c061`: отстававших было 29. Перенесены 36 мест из отчёта и то, что английские страницы получили с тех пор: общий Assistant двух Machine, Close и New Orchestrator Session с вопросом о фоновых задачах, ранний сброс
Limits, пароль в URL и телефоны в Masking, ежедневный Report, часы, которые перевели. Семь страниц пункта 4 прочитаны целиком.

- **Сделано до нас другими Ticket-ами и второй раз не писалось:** переводы, которые пришли вместе с Ticket-ами batch-ей 58–60. Экран вопросов на `ru/app-shell.md` описан словами worfy-jira 19 (Decide, шкала размера).
- **Не подошло из отчёта, одно место:** конец пункта о `workflow.md` («новый `worktree.base` действует после перезапуска worfy»). worfy-polish 517 это изменил: worfy смотрит на Profile каждые 2 секунды. Написано по-новому.
- **Commit в заголовках** — последний commit главной ветки, который менял английскую страницу. На самой ветке `feature-docs-lag.mjs` считает и отдельные commit-ы batch-ей 58–60, которых в главной ветке нет, поэтому он проверен на том виде, какой PR даст после squash.
- **Английская страница против кода, здесь не исправлено:**
  - `docs/features/browser.md:112-115`: вопрос о несохранённом один на все случаи, а при удалении Project-а экран говорит «Remove with unsaved changes?» (`src/renderer/projects/LeaveQuestion.tsx:14`).
  - `docs/features/assistant.md:354` и сам экран (`src/renderer/assistant/home.ts:69`, `:71`) посылают в «Settings → Linked machines», а раздел называется Machines.
  - `docs/features/assistant.md:356-365`: в таблице шесть состояний, в `src/renderer/assistant/home.ts:75-79` есть ещё два.
