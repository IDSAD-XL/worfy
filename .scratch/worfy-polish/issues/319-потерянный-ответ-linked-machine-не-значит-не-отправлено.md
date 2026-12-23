# 319 — Потерянный ответ Linked machine не показан как «не отправлено»

Type: task
Status: done 2026-12-23T05:39Z
PR: #3318
Branch: worfy-polish/319
Blocked by: 309
Source: чтение Linked machines на main `f936f05b8` агентом Orchestrator-а, 2026-12-23; показано по частям: другая сторона получила сообщение один раз, поле предлагает отправить его снова

Кто: агент. Глубина review — `medium`.

## Что происходит

В окне на другой Machine отправить сообщение в Session. Связь рвётся после доставки, но до ответа, или ответ идёт дольше
30 с. Текст возвращается в поле с ошибкой «… is unreachable», и повторный Send отправляет его второй раз.
`docs/features/link.md` называет пределом то, что запись при обрыве могла пройти, но экран говорит обратное. Code story
(`src/renderer/stories/story-build.ts`) этот случай уже различает по `LINK_LOST_ANSWER`.

## Что делаем

При `LINK_LOST_ANSWER` поле оставляет текст и говорит: «May have been sent: check the transcript before sending again». Если
после восстановления связи видно, что сообщение дошло, черновик очищается сам — только когда это можно узнать точно;
иначе остаётся текст с этой строкой. Те же слова по смыслу — там, где ответ теряется так же:
`src/renderer/canvas/nodes/SessionNode.tsx`, `src/renderer/project-panel/NeedsYou.tsx` («The answer did not go»),
`src/renderer/project-panel/ResumeAsk.tsx`, `src/renderer/changes/line-comments.tsx`.

## Готово, когда

- [x] Test на каждое из пяти мест: при потерянном ответе экран не говорит, что не отправлено; при обычном отказе — как сейчас.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/message-drafts.test.tsx test/unit/session-node-drop.test.tsx test/unit/project-panel-resume.test.tsx test/unit/project-panel-needs-you.test.tsx test/unit/changes-tray.test.tsx --repeats 9` exit 0 · mac - · 97eedded88c3a93fab7fd99b9cc383ef98344625
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <the eight changed test files> --repeats 9` exit 0 · mac - · 164f70904de8b20202949fda2184494096ef98ec
- [x] Contract test: связь рвётся после доставки `agent.send`; на другой стороне одно сообщение, поле показывает новую строку.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/lost-message-answer.test.tsx --repeats 9` exit 0 · mac - · 97eedded88c3a93fab7fd99b9cc383ef98344625
- [x] Одно правило и один текст на все места, без копий regexp.
  - evidence: commit pass · worfy-polish/319: a message whose answer the link lost reads as maybe sent · - - · 97eedded88c3a93fab7fd99b9cc383ef98344625
- [x] После перезагрузки окна черновик не выглядит ни разу не отправленным, или в «Итоге» сказано, почему это оставлено.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/message-drafts.test.tsx --repeats 9` exit 0 · mac - · 97eedded88c3a93fab7fd99b9cc383ef98344625
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/message-drafts.test.tsx --repeats 9` exit 0 · mac - · 164f70904de8b20202949fda2184494096ef98ec
- [x] `docs/features/link.md` обновлён. Mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <the six test files>` over 15 mutants, each exit 1 · mac - · 97eedded88c3a93fab7fd99b9cc383ef98344625
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <the four test files of the round>` over 13 more mutants, each exit 1 · mac - · 164f70904de8b20202949fda2184494096ef98ec
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3311 · - - · 7d33bc17c8a06006a8f8edc7f2920287b2b67f70

## Где в коде

- `src/shared/ipc/linked.ts` — `LINK_LOST_ANSWER`
- `src/renderer/session/MessageInput.tsx` и места выше

## Итог

Воспроизведено: на прежнем коде 17 новых unit test-ов красные, все на старом тексте ошибки. Contract test на прежнем коде до проверки
строки не дошёл (под jsdom не проходило pairing); после починки стенда его держат два mutant-а.

- **Правило и текст** — в `src/shared/ipc/linked.ts`: `mayHaveBeenSent` и `MAY_HAVE_BEEN_SENT`, над `LINK_LOST_ANSWER`. Правило берёт
  только потерянный ответ самого `agent.send`. Если потерялся ответ шага до него (Resume, проверка вложения), сообщение точно не ушло,
  и причина читается как раньше.
- **Пять мест.** Поле Session view, поле Session Node, ответ в Needs you, сообщение Session в ошибке (`ResumeAsk.tsx`) и комментарии
  Changes оставляют текст и говорят «May have been sent: check the transcript before sending again». Обычный отказ — как был.
- **Шестое место**, добавлено после review: «Ask the Session to rewrite» в `src/renderer/pr-inbox/DraftThread.tsx`, то же правило и текст.
- **После перезагрузки окна.** Обрыв, который теряет ответ, сам заставляет окно загрузиться заново, поэтому строка только в памяти
  пропала бы сразу. Отметка хранится рядом с черновиком (`src/renderer/session/drafts.ts`): это слова ушедшего сообщения, которые ещё есть
  в поле. Она уходит со следующей отправкой или когда не осталось ни одного из них: правка текста её оставляет, другой текст на его
  месте снимает. Пишется она после текста, поэтому полное хранилище не теряет сам текст. Если повторную отправку main отклонил, видны обе строки: сомнение о первой остаётся.
- **Другой текст, набранный до потери ответа,** не отмечен. Над ним стоит «Previous message: May have been sent: …», и строка уходит, когда
  поле очистили.
- **Сам черновик не очищается.** Запись transcript-а не говорит, из какой отправки она пришла: такой же текст там может быть другим
  сообщением. Узнать точно можно с id отправки в `agent.send`, в событиях и в очереди main; это широкая правка контракта, и в этом
  Ticket-е её нет.
- **Masking.** Возврат выбора после неудачной отправки (309) не изменён.
- Contract test рисует настоящее поле над настоящей связью двух Machine в одном процессе. Сторона main вынесена в
  `test/contract/lost-answer-machines.ts`: test-ы renderer-а и main проверяются разными проектами TypeScript.

Чего отметка не держит:

- Другой текст с общим словом («it», «the»), вставленный поверх старого, строку оставляет: лишняя строка дешевле второй отправки.
- Сообщение из одних вложений или одних комментариев черновика не имеет: строка видна до перезагрузки окна. Так же в Needs you и в Changes;
  комментарии Changes после неё остаются в tray без строки.
- Main отвечает одинаково, когда связь порвалась во время вызова и когда её уже не было. Сообщение, отправленное при известном обрыве,
  точно не ушло, но строка та же.

Mutant-ы первого шага, 15, все красные: правило без имени канала; правило выключено; в поле и в Node — потерянный ответ не узнан и сомнение после отказа
забыто; строка не показана без черновика; отмечен чужой текст; отметка не записана, не прочитана, не снята с пустым полем, не снята с
черновиком; прежний текст в Needs you, в `ResumeAsk.tsx` и в Changes.

После review — пять замечаний, 10 test-ов сначала красные, ещё 13 mutant-ов, все красные: отметка не сужается, снята любой правкой, берёт
слова второй отправки, прочитана с чужим словом, записана до текста; строка не снята с пустым полем или снята вместе с отказом; нет
«Previous message» в поле и в Node; сомнение после отказа забыто в поле и в Node; `SessionView.tsx` отдаёт ошибку без имени канала; прежний
текст в `DraftThread.tsx`.

Не проверено: две настоящие Machine и собранное приложение. gate fast не запускался: полный run делает CI.
