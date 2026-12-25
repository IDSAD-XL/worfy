# 461 — Browser отпускает прежний разговор, и мелкие потери в окнах

Type: task
Status: done 2026-12-25T16:09Z
PR: #3468
Branch: worfy-polish/461
Blocked by: 428, 429, 439, 451
Source: остатки ticket-ов 428, 429, 439, 451 и 452, 2026-12-25; показано чтением кода, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **«New Orchestrator Session» не отпускает Browser-ы прежнего разговора** (`src/main/agent/orchestrator.ts:437-450`): Browser остаётся «Claude is driving» и отказывает другим Session, пока человек его не возьмёт. Отпускать, как при `/clear` (ticket 439).
2. **Browser из Trash или после undo** помнит прежний разговор (`docs/features/browser.md:200`): вернувшийся Browser не принадлежит разговору, которого нет.
3. **Прокрутка.** Browser, разбуженный на новом адресе, получает прокрутку прежней страницы (`src/main/browser/live.ts:833`). Прокрутку возвращать только той же странице.
4. **PR inbox.** На открытой панели PR набранное и стёртое, потом Session переписала черновик, потом blur: в файл уходит старый текст (`save` в `DraftThread.tsx`). Без правок человека blur ничего не пишет.
5. **Needs you.** Строка «May have been sent» теряется, если вопрос свернуть и открыть (`NeedsYou.tsx`, состояние `problem`): хранить её рядом с черновиком в `ask-drafts.ts`.
6. **Canvas.** Переход к Session из sidebar (`SessionNodes.tsx`) и «Go to» в Command palette (`CanvasFind.tsx`) берут размер Canvas у React Flow: после смены размера окна под открытым чатом Node может оказаться не в центре. Взять размер так, как в `epics.ts` после ticket-а 451.

Без native select, checkbox и radio. Вид окон не меняется.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the tests of this ticket: exit 0; red without the fixes · mac - · 134e5d0fefe433276c882e0a2b6aec2f9087fc3a
- [x] Прежние test-ы этих модулей зелёные, mutant-ы красные. Страницы `docs/features` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 84 test files of these modules and around them: exit 0; 11 mutants red · mac - · 134e5d0fefe433276c882e0a2b6aec2f9087fc3a
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3464 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/agent/orchestrator.ts`, `src/main/browser/`, `src/main/history/` или место Trash, `src/renderer/pr-inbox/DraftThread.tsx`, `src/renderer/project-panel/`, `src/renderer/canvas/`

## Итог

Все шесть пунктов подтвердились красными test-ами. Во втором Trash ни при чём: Browser туда не попадает, остаётся ⌘Z.

1. **«New Orchestrator Session»** отпускает Browser-ы прежнего разговора: они остаются на Canvas как Browser-ы человека, их никто не ведёт, и любая Session может их взять. То же при следующем Wave Autopilot-а (с первым ответом его Session), при
   другом Vendor-е или account-е и при пропавшем transcript-е. Если прежний разговор показывает ещё один Node, Browser-ы остаются за ним. Ticket 439 при `/clear` не отпускает Browser-ы, а передаёт их следующему разговору; здесь использован тот же
   вызов, только без следующего разговора.
2. **⌘Z.** Закрытый Browser возвращается со своим владельцем, пока на Canvas есть Node того разговора, хотя бы спрятанный. Иначе он возвращается как Browser человека. В Trash main класть Browser отказывается, а с Session из Trash он приходит после
   неё, поэтому там ничего не менялось.
3. **Прокрутка** возвращается только странице с тем же адресом. Адрес, набранный во сне, место внутри страницы (`#…`) и страница, куда отправил сайт, открываются как обычно. То же при переходе страницы в другое окно.
4. **PR inbox.** Набранное и стёртое не считается правкой: blur ничего не пишет, а поле при следующем чтении файла показывает новый текст Session. Если в пути сохранение другого текста, возврат к старому остаётся правкой.
5. **Needs you.** «May have been sent» и другие строки отказа хранятся рядом со словами в `ask-drafts.ts` и уходят со следующим ответом или вместе с вопросом. То же у сообщения в Session с ошибкой (`ResumeAsk.tsx`), там была та же потеря. Отказ,
   пришедший после ухода вопроса, под следующим вопросом того же Ticket-а не виден, даже если тот уже на экране или пришёл в одном списке вместо прежнего.
6. **Canvas.** Session из sidebar и «Go to» центрируются по размеру, который Canvas имеет сейчас. Способ из `epics.ts` вынесен в `src/renderer/canvas/centre-on.ts`; через него теперь идут Epic, Session, «Go to» и Find.

Осталось:

- Snippet terminal-ы прежнего разговора Orchestrator-а остаются с ним. Работающая команда не останавливается.
- Browser, открытый живой Session без Node на Canvas, после закрытия и ⌘Z возвращается как Browser человека.

Проверено:

- 11 mutant-ов новых правил красные.
- Новые test-ы с `--repeats 9` зелёные. В изменённых файлах целиком 13 прежних test-ов (`canvas.test.tsx`, `browser-frames.test.ts`) с повторами красные; они так же красные на базе, а в одном проходе зелёные.
- 84 test-файла этих модулей и соседних: exit 0. В `session-nodes-overlay.test.tsx` фикстура получила элемент Canvas с размером, без него четыре test-а ждали размера.
- `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`, `check-cyrillic`: exit 0.
- После review закрыты три замечания: поздний отказ под следующим вопросом, возврат к старому тексту, когда чтение и ответ сохранения приходят до одной отрисовки, и test на спрятанный Node владельца Browser-а. Test-ы первых двух красные без
  исправления, третий красный на mutant-е. Изменённые test-файлы с `--repeats 9`: exit 0.

Не проверено: e2e, окно Electron, настоящий Claude, Windows.
