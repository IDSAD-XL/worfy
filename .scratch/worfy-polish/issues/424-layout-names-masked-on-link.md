# 424 — Linked machine получает имя внешней Session в Layout через Masking

Type: task
Status: done 2026-12-25T02:30Z
PR: #3431
Branch: worfy-polish/424
Blocked by: 412
Source: отчёт агента тикета 418, 2026-12-25; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

Node Session, начатой вне worfy, хранит её имя (`data.name`). Список Session (`claudeHome.sessions`) уходит на Linked machine через Masking, а `layout.get` и `layout.changed` (`src/main/ipc/layout.ts`) отдают Layout как есть, вместе с этим именем. Имя часто взято из первого сообщения, в нём может стоять то, что Masking в этом Project-е прячет.

## Что делаем

- Сначала проверь test-ом, что это так: Project с Masking, внешняя Session с именем, в котором есть спрятанное значение, вызов от Linked machine. Окажется, что имя уже скрыто или на Linked machine не уходит, — напиши и остановись.
- Имя в ответах и событиях Layout для Linked machine проходит через Masking той же функцией, что в `claudeHome.sessions` и в Trash (418). Другие пути, которыми Layout уходит (Trash, архив, Undo), проверь и назови.
- Окна этой Machine получают Layout без изменений; файл Layout не меняется.
- Возврат с Linked machine: операция, которая несёт Node целиком (undo, restore, duplicate), не должна записать placeholder вместо имени. Если такой путь есть, main берёт имя из своего Layout.
- Цена: `layout.changed` идёт часто (перетаскивание). Не маскируй заново то, что не изменилось.
- Текст заметки и имя Card уходят как есть: так решено, их человек положил на Canvas сам. Это не меняем.

## Готово, когда

- [x] Test-ы, красные без исправления: `layout.get`, `layout.changed`, Undo с Linked machine, Project без Masking, имя без спрятанных значений.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 22 tests of layout-linked-names.test.ts: exit 0; 17 of them red without the fix · mac - · 8bd86b417d559bdcb4fa26b3cd628528a74f6feb
- [x] Прежние test-ы Layout и связи зелёные, mutant-ы красные. `docs/features/masking.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 190 test files of the Layout, the Trash, Masking and the link: exit 0; 29 mutants red, `pnpm lint` exit 0 · mac - · 8bd86b417d559bdcb4fa26b3cd628528a74f6feb
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3429 · - - · 6ce7e47341a97bb638f1247312e54ac61168c605

## Где в коде

- `src/main/ipc/layout.ts`
- `src/main/agent/client-events.ts` — `linkedAnswer`
- `src/main/browser/read-only.ts` — так уже убирают адреса Browser-ов

## Итог

- **Дефект есть.** Test-ы показали: `layout.get`, `layout.changed` (и Layout, и операция в нём), ответы `layout.apply` и `layout.restoreBatch` отдавали Linked machine имя внешней Session как есть.
- **Исправление.** Новый модуль `src/main/layout/linked.ts` (`LinkedLayouts`), его зовёт `src/main/ipc/layout.ts`. Имя идёт через `linkedAnswer`, как в Trash: по таблице самой Session и детекторам Project-а. Окна этой Machine и
  `layout.json` не меняются. `src/main/agent/client-events.ts` править не пришлось.
- **Имя, которое обрезал список** (200 символов с «…» на конце, 199 — если обрезка разделила бы emoji), идёт туда без последнего слова, как в Trash: часть значения Masking не узнаёт.
- **Masking не удался** — вместо имени стоит «Not shown here: worfy could not mask this text», сам Layout уходит.
- **Возврат с Linked machine.** Путь один: ⌘Z после Remove посылает Node целиком (`create`). В Layout его уже нет, поэтому «взять имя из своего Layout» нельзя: main помнит, какое имя стояло за посланным, и пишет его. Restore из Trash и
  из архива посылают только id, duplicate для Session нет.
- **Новый Node с Linked machine** (сама ставит Node живой Session или Show в истории) несёт имя с placeholder-ом, которого main через Layout не посылал. Такое имя не сохраняется: Node показывает имя из истории Session. То же после перезапуска
  worfy между Remove и ⌘Z.
- **Цена.** Имя маскируется заново, только если сменилось оно, настройки Masking Project-а или таблица Session. 200 внешних Session: первый раз 44 мс, дальше 3 мс на изменение. Без Linked machine не делается ничего.
- **Операция в `layout.changed`.** Имя замаскировано и в `create`, и в `patchData`; второй сегодня никто не посылает.
- **Другие пути Layout.** `layout.archived` и `layout.recentBatches` несут только число, `layout.archiveCandidates` — id, Trash — имя через Masking (418).

Что стоит знать:

- Имена, которые Linked machine записала в Layout с placeholder-ами до этого исправления, такими и остаются.
- Правило обрезанного имени повторяет `withoutCutWord` из `src/main/ipc/trash.ts`: тот файл не в этом ticket-е. Там длина 199 не учтена, и Trash может послать такое имя с частью значения.

Проверено: 17 из 22 новых test-ов красные без исправления; остальные 5 держат то, что не меняется (Masking выключен, имя без спрятанных значений, Session без имени, никто не слушает, ⌘Z с обрезанным именем). `--repeats 9`, `pnpm typecheck`,
`pnpm lint`, 29 mutant-ов красные. 188 файлов test-ов Layout, Trash, Masking и связи прошли, ещё 2 пропускают себя сами. Не проверялись окно Electron, две настоящие машины и Windows. gate fast не запускался: полный run делает CI.

Review нашёл пять мелочей, все закрыты: имя в операции `patchData`, обрезка до 199 символов, test-ы на две Session с одинаковым замаскированным именем и на таблицу Codex, исключение про перезапуск в `docs/features/masking.md`.
