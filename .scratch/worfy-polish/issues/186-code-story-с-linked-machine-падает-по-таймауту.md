# 186 — Code story, запущенная с другой машины через Link, падает по таймауту

Type: bug
Status: done 2026-12-02T23:53Z
PR: #2540
Branch: worfy-polish/186
Blocked by: None — can start immediately
Source: владелец 2026-11-30: «если билдить код стори смотря с другого компа, то он видимо падает в таймаут».
Toast «Failed — stories.make: <machine> did not answer in time».

Кто: агент. Глубина review — `medium`.

## Что происходит

- Владелец смотрит Project другой машины (Linked machine, связь через Link) и жмёт сборку Code story.
- `stories.make` (`src/shared/ipc/stories.ts:309`, handler `src/main/ipc/stories.ts`, `StoryMaker.make` в
  `src/main/stories/by-button.ts`) держит один invoke всю сборку — это минуты.
- Вызов через Link ждёт ответа `CALL_TIMEOUT_MS = 30_000` (`src/main/link/connection.ts:13`);
  `RemoteCalls.call` (`src/main/link/remote-calls.ts:165`) не передаёт свой `timeoutMs`. Через 30 s вызов
  отвечает `stories.make: <machine> did not answer in time` (`remote-calls.ts:178`).
- Сборка на Linked machine идёт дальше и заканчивается. Окно же показывает ошибку
  (`src/renderer/stories/story-build.ts:160`, `make`) и не переходит на `follow` (`story-build.ts:167`), хотя
  `stories.running`, `stories.activity` и `stories.made` (worfy-polish 122) уже умеют показать идущую сборку.
- `stories.build` — та же форма вызова: проверь и его.

## Что строить

1. Окно, получив на `stories.make` (и `stories.build`, если он так же долог) ответ «did not answer in time» или
   «unreachable» при живой связи, не показывает ошибку, а идёт в `follow(target)`: спрашивает `stories.running` и
   показывает идущую сборку, её строки и итог по `stories.made`.
2. Если `stories.running` отвечает `null` (сборка не началась или уже кончилась) — окно показывает готовую story,
   если она сохранена, иначе ту же ошибку, что сейчас.
3. Таймаут Link не поднимается (правило проекта: timeout не поднимаем). Если окажется, что события `stories.*` с
   Linked machine не доходят до окна, — это находка в «Итог» и вопрос владельцу, а не правка таймаута.

## Где в коде

- `src/renderer/stories/story-build.ts` — `make`, `start`, `follow`, `begin`.
- `src/main/link/remote-calls.ts` — тексты `NO_ANSWER` и `unreachable`, которые видит окно.
- Test-ы: `test/unit/story-build-button.test.tsx`, `test/contract/stories-handler.test.ts`,
  `test/contract/remote-calls.test.ts`.

## Готово, когда

- [ ] Сначала красный test: `make` получает «<machine> did not answer in time», `stories.running` отдаёт идущую
  сборку — сейчас окно показывает ошибку. Test красный до правки — в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/story-build-button.test.tsx` exit 0 (before the fix exit 1, 8 failed) · mac - · f28079bef1a07132bd207f77f56b8635f5a0936b
  - evidence: review pass · PR #2540 · - - · fa358d9bf38ca523a7cabd3d2c5632913c4ff9e2
- [ ] После правки окно показывает идущую сборку и потом её итог по `stories.made`: test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/story-build-button.test.tsx test/contract/remote-calls.test.ts` exit 0 · mac - · f28079bef1a07132bd207f77f56b8635f5a0936b
  - evidence: review pass · PR #2540 · - - · fa358d9bf38ca523a7cabd3d2c5632913c4ff9e2
- [ ] `stories.running` отвечает `null` — окно показывает сохранённую story или прежнюю ошибку: test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/story-build-button.test.tsx` exit 0 · mac - · f28079bef1a07132bd207f77f56b8635f5a0936b
  - evidence: review pass · PR #2540 · - - · fa358d9bf38ca523a7cabd3d2c5632913c4ff9e2
- [ ] Обычная ошибка `stories.make` (не таймаут) показывается, как раньше: test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/story-build-button.test.tsx` exit 0 · mac - · f28079bef1a07132bd207f77f56b8635f5a0936b
  - evidence: review pass · PR #2540 · - - · fa358d9bf38ca523a7cabd3d2c5632913c4ff9e2
- [ ] `pnpm lint`, `pnpm typecheck`, все unit и contract test-ы модулей `stories` и `link` — exit 0; `ci-ok` зелёный
  на head PR.
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck` and the 56 unit and contract test files of stories and link, exit 0 each · mac - · f28079bef1a07132bd207f77f56b8635f5a0936b
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46994942458/job/143883183218 · ci - · fa358d9bf38ca523a7cabd3d2c5632913c4ff9e2

## Итог

**Что сделано** (`src/renderer/stories/story-build.ts`). На ответ `stories.make: … did not answer in time` или
`… is unreachable` окно спрашивает `stories.running`. Идёт сборка — окно показывает её строки и заканчивает по
`stories.made` (и тогда, когда нажатие присоединилось к сборке другого окна: держится её `storyId`). Сборки нет — окно
открывает сохранённую story; нет и её — прежняя ошибка. Таймаут Link не менялся. Два текста и
шаблон, по которому окно узнаёт потерю ответа, — в `src/shared/ipc/linked.ts`; `remote-calls.ts` берёт тексты оттуда.

**События `stories.*` с Linked machine доходят до окна — проверено по коду, вопроса владельцу нет.** Путь:
`buttonBuildEvents` (`src/main/ipc/stories.ts:424-425`) шлёт `stories.activity` и `stories.made` каждому client-у, в том
числе соединению Link. `LinkSender` (`src/main/link/ipc-adapter.ts`) пропускает их: оба канала `project` и `read`.
`RemoteCalls` (`src/main/link/remote-calls.ts:118`) проверяет схему; `src/main/ipc/linked.ts:43` отдаёт их окнам как
`linked.event`; `src/renderer/ipc.ts:99` раздаёт подпискам окна на этой Machine. Отрезок через настоящее соединение
держит новый test в `test/contract/remote-calls.test.ts` (уровни all и read-only), остальное — `stories-handler.test.ts`
и `ipc-renderer.test.tsx`. Смена соединения меняет epoch, и окно загружается заново
(`src/renderer/projects/useProjects.ts:202`), кнопка подхватывает сборку через `follow`. Исключение прежнее: события
Project-а, локального для Machine (Demo project), наружу не идут, но такой Project с другой Machine и не виден.

**Решения, где тикет молчит:**
- «При живой связи» отдельно не проверяется: это и показывает ответ на `stories.running`. Не ответил — прежняя ошибка.
- `stories.build` так же долог, но не тронут: в приложении его не вызывает ни одна кнопка (`start` зовут только test-ы), а
  main находит только сборки по кнопке, `stories.running` о нём не знает.
- После **Rebuild story** без идущей сборки — прежняя ошибка: сохранённая story может быть той, что заменяли.
- Ключ сохранённой story окно знает для Epic и для PR с `owner/name`. У карточки Ticket с `PR: #N` его нет — прежняя
  ошибка (комментарий `shortcut:`). Идущая сборка показывается и там.
- Сохранённая story при кнопке не на экране — toast, а не открытие поверх; нажатый до потери ответа Stop остаётся нажатым.
- Страница `docs/features/code-stories.md` дополнена (поведение на Linked machine); перевод — по общему правилу, не здесь.

Проверки (commit f28079bef):
- красный test сначала: `node scripts/vitest-electron.mjs test/unit/story-build-button.test.tsx` — exit 1, 8 failed; окно
  показывало «stories.make: Mini did not answer in time». После этого в одном из них (Stop) уточнена проверка вида кнопки.
- тот же файл после правки — exit 0; 56 файлов unit и contract test-ов stories и link — exit 0, 1016 passed, 1 skipped;
  после раунда review (test-ы и общие тексты) — exit 0, 1021 passed, 1 skipped.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0. gate fast не запускался (бриф): весь набор — CI.
- 12 мутантов (каждый из двух текстов не считается потерей; любая ошибка считается; нет проверки, что сборка ещё держится;
  идущая не берётся; rebuild открывает сохранённую; `reused`; Stop забыт; `storyId` не берётся; ключ без репозитория;
  неответ `stories.running` идёт к сохранённой; сохранённая не ищется) — каждый красный. После review ещё 6: взятая
  сборка останавливается при уходе кнопки; имя Machine без пробелов; шаблон без `^`, без `$`, без канала; ответ о прежнем
  нажатии вытесняет новое — красные.
- Не проверено: две настоящие Machine; `ci-ok` на head PR ждёт Orchestrator.
