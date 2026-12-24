# 393 — Card, открытая в двух местах, не стирает данные старой копией

Type: task
Status: done 2026-12-24T19:35Z
PR: #3405
Branch: worfy-polish/393
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24, подтверждено красными test-ами (scan canvas, 1 и 3): worfy-orch/scans/canvas/scan-card-two-copies.test.ts, scan-trash-late-save.test.ts

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Card стоит на Canvas и открыта ещё раз: focus mode, Pinned Card, второе окно. Обе страницы живы. Человек меняет данные в одной, возвращается к
   другой, где страница осталась старой, и что-то отмечает. `worfy.data.set` пишет старое значение целиком: сделанное в первой пропало молча.
   `src/renderer/canvas/card-bridge.ts` о записи другим копиям не сообщает.
2. Card, которую удалили, пока её вкладка ещё жива (не меньше 100 мс), успевает записать `data.set`: `card-data/<id>.json` появляется снова, Restore и ⌘Z отказывают
   («A Card with id … exists again»), через 3 дня запись корзины удаляется. `src/main/cards/data.ts`, `set()` не проверяет, что Card ещё есть.

## Что делаем

- **1.** Копия, чьи данные записала другая копия, загружается заново прежде, чем человек снова работает в ней: когда становится видимой или получает фокус или
  указатель. Копия, в которой человек работает сейчас, не перезагружается. Две видимые копии, которые обе пишут по таймеру, не перезагружают друг друга по кругу. Card без
  второй копии не меняется. API Card (`window.worfy`) остаётся прежним.
- **2.** `data.set` Card, папки которой уже нет, получает отказ и ничего не создаёт.

## Готово, когда

- [x] Test-ы на оба пункта, красные без исправления; test на две копии, которые пишут по таймеру, и на второе окно.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/card-copies.test.tsx test/contract/card-data.test.ts test/contract/card-bridge.test.ts test/contract/card-api.test.ts test/contract/trash.test.ts --repeats 9` exit 0 · mac - · bd1e7bf26afcb6d59b017705c6c1ba49a2972af5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/card-copies.test.tsx test/contract/card-data.test.ts test/contract/card-bridge.test.ts test/contract/card-api.test.ts test/contract/trash.test.ts --repeats 9` exit 0 · mac - · 610fd78aa6e7d8203194115ce3e794e12fe76693
- [x] Прежние test-ы Cards, focus mode и корзины зелёные, mutant-ы красные. `docs/features/cards.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 100 test files around Cards, Canvas, focus mode, the trash and the Project panel exit 0; 28 mutants red · mac - · bd1e7bf26afcb6d59b017705c6c1ba49a2972af5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on the 100 test files around Cards, Canvas, focus mode, the trash and the Project panel exit 0; 33 mutants of the second round red · mac - · 610fd78aa6e7d8203194115ce3e794e12fe76693
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3396 · - - · 01de3a0eb60025b3ba79f22d7fb5edf55415cd35

## Где в коде

- `src/renderer/canvas/card-bridge.ts`
- `src/main/cards/data.ts`
- `docs/features/cards.md`

## Итог

- **Старая копия загружается заново, когда к ней приходят.** Окно считает записи данных каждой Card и помнит, какую из них видела страница каждой копии
  (`src/renderer/canvas/card-bridge.ts`). Копия, после которой данные изменила другая, загружается заново, когда становится видимой, когда на неё приходит
  указатель или фокус, или когда её окно получает фокус, а указатель или фокус уже на ней (`src/renderer/canvas/card-copies.ts`).
- **Фокус остался внутри копии.** Приход указателя всё равно загружает её, если у окна не было фокуса или новые данные пришли из другого окна.
- **Запись без изменений** не делает другие копии старыми: main сравнивает её с файлом и события не шлёт.
- **Не загружается заново**: копия, с которой указатель не уходил; единственная копия; страница, которая данных не читала и не писала. Две видимые
  копии, которые пишут по таймеру, друг друга не трогают.
- **Второе окно и Linked machine.** После записи main шлёт всем окнам `cardApi.dataChanged`: Project, Card и id окна, которое записало, без самого
  значения. По каналу `project` событие доходит и до окна на другой Machine.
- **Медленная связь.** Запись, на которую main ещё не ответил, уже делает другие копии старыми.
- **Старая страница молчит.** Новая копия — это новый iframe; что старая страница присылает, закрываясь, отбрасывается.
- **Удалённая Card.** `data.set` Card, папки которой нет, получает отказ «Card … was deleted: its data is not saved» и ничего не создаёт; Restore работает.
- `window.worfy` не изменился.

Что стоит знать:

- Перезагрузка стирает то, что страница держала только в памяти: набранный и не сохранённый текст. Так бывает, только если после неё записала другая копия.
  Принятая цена: Card, которая в другом окне пишет по таймеру, сотрёт набранное здесь, когда указатель уйдёт с копии и вернётся.
- Неудавшаяся запись другой копии тоже может вызвать перезагрузку, если человек пришёл к старой копии, пока main не ответил.
- Копии, которые обе пишут по таймеру, по-прежнему затирают запись друг друга: `data.set` заменяет всё значение.
- Пока есть старая копия, окно смотрит на неё каждые 200 мс: о закрытии focus mode и о возврате фокуса окна внутрь iframe страница событий не получает.
- На другой Machine со старым worfy события нет: запись из второго окна там, как раньше, не замечается.
- Правки вне списка «Где в коде»: `src/shared/ipc/card-api.ts`, `src/main/ipc/card-api.ts`, `src/renderer/canvas/overlays/CardBridge.tsx`,
  `src/renderer/canvas/nodes/card-frame.ts`, `CardNode.tsx`, `src/renderer/project-panel/PinnedCardTab.tsx` — без них нельзя узнать о записи из другого окна и
  заменить iframe. `CARDS_DIR` переехал из `src/main/cards/store.ts` в `data.ts`.
- В настоящем окне не проверено: Electron в этой Wave не запускался. В test-ах события указателя, фокуса и видимости подставлены.

28 mutant-ов, все красные. gate fast не запускался: полный run делает CI.

**После review** (REJECTED, один med): указатель и фокус считаются отдельно, запись без изменений не считается, test-ы на `stop()`, `visibilityState`,
`pointerout` и `screen`. 33 mutant-а этого раунда красные.
