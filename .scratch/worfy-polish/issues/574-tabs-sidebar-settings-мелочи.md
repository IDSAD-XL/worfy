# 574: Tabs, sidebar и Settings: мелочи после 552, 553, 555 и 536

Type: task
Status: done 2026-12-28T19:36Z
PR: #3632
Blocked by: 536, 552, 553, 555
Source: review этих Ticket-ов, находки уровня low, 2026-12-28

Кто: агент. Глубина review — `low`.

## Что делаем

1. Node показанной Session ушёл, пока курсор стоял в её поле: фокус переходит в поле соседнего tab-а.
2. Текст в поле Rename у Vendor-а не теряется молча при уходе из раздела (`src/renderer/settings/VendorsSection.tsx:258`).
3. Demo: папка, удалённая руками вместе с Project-ом на экране, и возврат после неудачного запуска спрашивают о несохранённом, как любой переход (`demo.ts`, `forget`, `:421`).
4. ⌘Z после Remove возвращает тот же Node, а не второй (`src/renderer/canvas/history.ts:802`).
5. Test-ы: `isLeaving` и `waits` у «New session» (`src/renderer/session/new-session.ts:26`), `agentId` в `session-tabs.ts:170`. `palette-commands.test.tsx:687,914` зелёный с `--repeats 9`.

## Готово, когда

- [ ] Пункты 1–5: test на каждый, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 78 test files of the changed modules, 2711 passed, 17 skipped, exit 0; 18 mutants red · mac - · ecd1c6c7f727fd3625dd2c350abd41dac0ce95ac
  - evidence: review pass · PR #3622 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/`, `src/renderer/settings/VendorsSection.tsx`, `src/renderer/canvas/history.ts`, `src/main/getting-started/demo.ts`

## Итог

1. **Фокус.** Node показанной Session ушёл, пока курсор стоял в её поле: фокус получает поле соседнего tab-а, а после последнего — поле Orchestrator-а. Если курсор был в другом месте, фокус не трогаем.
2. **Rename у Vendor-а.** Несохранённую метку Settings теперь держит как правки Pipeline: другой раздел, закрытие окна и Guide сначала спрашивают. `useUnsavedEdits` знает нескольких владельцев сразу.
3. **Demo.** Вопрос «Remove with unsaved changes?» — нативный диалог на окне, которое нажало кнопку; по умолчанию «Stay». Задаётся в трёх местах: папка удалена руками, создание оборвалось (в Ticket-е не названо, но страницы там закрываются так же), создание не удалось. «Stay» при неудаче оставляет demo целиком, следующее «Create demo project» уберёт его первым.
   Нативный, а не вопрос внутри окна: он возникает посреди работы main, и ответ, который окно не прислало, остановил бы очередь demo.
   Заодно: неудача больше не уводит человека из третьего Project-а, который он открыл тем временем.
4. **⌘Z после Remove.** Если у Session с тех пор появился другой Node, второй не ставится, а toast говорит, где тот: на Canvas, скрыт или в Archive. Правило и слова те же, что у Restore из Trash; общий код в `src/shared/layout/derived.ts`.
5. **Test-ы.** `isLeaving` (новая Session и клик по строке Finished), `waits` (Archive ждёт, «New session» активна), `agentId`. `palette-commands.test.tsx` падал с `--repeats 9` из-за номеров состояний, которые начинались заново; теперь они только растут.

Не защищено: набранное в шаге Add account Vendor-а — кнопки, которая его открывает, в приложении ещё нет.

Файл `src/renderer/canvas/history.ts` общий с Ticket-ом 562: изменены import, `takeAndBring` и один её вызов.

Поиск qmd по теме нашёл Ticket-ы 536 и 552 и описание перехода между Project-ами; решений против этого плана нет.

Проверено: test-ы затронутых модулей, 18 mutant-ов (все красные), types, eslint, `check-feature-docs`, снимки вопроса и toast-а в обеих темах. Не запускались e2e, окно приложения с настоящим диалогом, Windows и gate fast.
