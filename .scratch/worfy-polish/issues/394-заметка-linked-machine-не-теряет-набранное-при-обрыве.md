# 394 — Заметка на Canvas Linked machine не теряет набранный текст при обрыве связи

Type: task
Status: done 2026-12-24T19:35Z
PR: #3405
Branch: worfy-polish/394
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24, подтверждено красным test-ом (scan canvas, 2): worfy-orch/scans/canvas/scan-note-refused.test.tsx

Кто: агент. Глубина review — `medium`.

## Что происходит

Человек печатает в Note на Canvas Linked machine, связь рвётся. Запись получает отказ «… is unreachable», но `NoteNode.tsx` не отличает отказ от успеха: `unsent` уже
очищен, и поле возвращается к последнему сохранённому тексту. Набранное с того момента исчезает без слова. `apply` в `Canvas.tsx` причину отказа не возвращает.

## Что делаем

- `apply` говорит, что запись не принята и почему. Note при отказе оставляет текст на экране, показывает, что он не сохранён, и отправляет снова, когда связь вернулась.
- Окно после долгого обрыва загружается заново: несохранённый текст переживает и это (на своей машине, ничего не отправляя).
- Если за время обрыва текст заметки изменил кто-то другой, ни один из двух текстов не пропадает молча. То же правило, что у `textVersion` в `update_node`.
- Любой другой отказ записи (не только связь) обрабатывается так же. Обычная заметка на своей машине ведёт себя как прежде.

## Готово, когда

- [x] Test-ы: отказ и повтор, перезагрузка окна, чужая правка за время обрыва; красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/note-unsaved.test.tsx test/unit/note-node.test.tsx` exit 0 · mac - · f78e18bcaba42fcec248694b819c32fa59b3afd3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/note-unsaved.test.tsx test/unit/note-node.test.tsx` exit 0, round 1 · mac - · 6d0e24174ea347b748eed3c4cd6627d166526cf2
- [x] Прежние test-ы Canvas и Note зелёные, mutant-ы красные. `docs/features/canvas.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 123 test files that import the Canvas, its nodes or useProjects: exit 0 · mac - · f78e18bcaba42fcec248694b819c32fa59b3afd3
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 123 test files that import the Canvas, its nodes or useProjects: exit 0, round 1 · mac - · 6d0e24174ea347b748eed3c4cd6627d166526cf2
- [x] Screenshot заметки с пометкой «не сохранено» проверен Orchestrator-ом (свои компоненты, отступы).
  - evidence: screenshot pass · Note with Not saved and Changed elsewhere, light and dark, looked at by the Orchestrator; owner accepted an agent check (owner decision 2026-11-11 Q3) · mac dev · 130f916e34b38d6a342a23f1d0ce2e84ae6df262
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3395 · - - · 01de3a0eb60025b3ba79f22d7fb5edf55415cd35

## Где в коде

- `src/renderer/canvas/nodes/NoteNode.tsx`
- `src/renderer/canvas/Canvas.tsx`
- `docs/features/canvas.md`

## Итог

- **Отказ виден.** `apply` на Canvas отдаёт причину отказа. Note оставляет набранное на экране, в заголовке — «Not saved», причина — в tooltip. Любой
  отказ записи идёт тем же путём, и на своей машине тоже.
- **Повтор.** worfy отправляет текст сразу и потом каждые 5 секунд, пока открыт Canvas этого Project-а. Текст лежит в localStorage окна, поэтому переживает
  перезагрузку окна и перезапуск worfy; другим машинам он не отправляется.
- **Чужая правка.** Перед каждым повтором worfy заново читает Layout и пишет только поверх текста, который человек видел или сам отправил, либо поверх
  пустого: правило `textVersion`. Иначе ничего не пишет: в Note остаётся набранное здесь, под заголовком — «Changed elsewhere» и «Keep both». Кнопка
  ставит чужой текст выше своего, через пустую строку, и сохраняет оба.
- **Короткий обрыв.** Пока машина недоступна, и от её возвращения до перезагрузки окна, набранное сразу идёт через эту проверку: вызов, который ждёт
  связи, выполнился бы уже после чужой правки.
- **Note удалили за это время** — toast «A note was deleted before its last text was saved» с кнопкой «Copy text».

Что стоит знать:

- Кроме файлов из «Где в коде» изменены `layout-ops.ts`, `useLayout.ts`, `tidy.ts`, `arrange-by-epic-command.ts` (тип ответа `apply`), `canvas.css` и
  `useProjects.ts` (`followedNow`: следит ли окно за своей машиной сейчас). Новый модуль — `nodes/note-unsaved.ts`.
- Если текст не сохранён, а человек перешёл в другой Project, повтор ждёт, пока он вернётся.
- Два окна с несохранёнными текстами одной Note делят одну запись в хранилище: после перезагрузки останется набранный позже (`shortcut:` в модуле).
- Пока связь цела, одновременная правка с двух экранов работает как раньше: побеждает последняя запись.
- Окно Linked machine, закрытое до ответа main, хранит текст. Если запись всё же прошла и Note потом изменил кто-то другой, при открытии будет лишний
  вопрос «Changed elsewhere»; текст при этом не теряется. А если Note за это время вернули к прежнему тексту, при следующем открытии набранное вернётся
  в неё: worfy видит текст, поверх которого печатали, и пишет снова.
- Если worfy на другой машине перезапускался, окно не берёт её Layout до своей перезагрузки. Уже записанный текст до неё стоит с «Not saved», чтобы экран
  не вернулся к старому.
- Чужая правка ровно между чтением и записью повтора будет заменена: проверка прежнего текста в main — отдельный ticket.

Вопрос владельцу: хватает ли одной кнопки «Keep both»? Рекомендация — да: она ничего не теряет, лишнее человек удалит сам. Другой вариант — добавить
«Use theirs», которая отбрасывает своё.

Раунд 1 (verdict 3395-r1): test-ы на три правила, которые хранят набранное; окно не удаляет и не переписывает более новый текст другого окна, пока само
не набрало новый; «Keep both» берёт и последние буквы; toast о полном хранилище — один раз до сохранения; в узкой Note остаётся только «Not saved».

Проверено: новые test-ы (`note-unsaved.test.tsx`, 26 штук) на настоящем Canvas с подставным main; 41 mutant красный. Один выжил: `defaultValue`
с текстом main виден только до первого effect-а. Ещё один показал лишнюю строку, она удалена. gate fast не запускался: полный run делает CI. Не проверялись настоящая вторая машина, окно Electron и Windows.
