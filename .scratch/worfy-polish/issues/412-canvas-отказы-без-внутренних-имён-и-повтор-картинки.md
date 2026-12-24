# 412 — Canvas: отказы без внутренних имён, картинка с Linked machine загружается сама после обрыва

Type: task
Status: claimed 2026-12-24T23:40Z
Branch: worfy-polish/412
Blocked by: None — can start immediately
Source: review тикетов 407 и 410, scan хранилища (2026-12-24 и 2026-12-25)

Кто: агент. Глубина review — `medium`.

## Что происходит

Прочитано в коде, test-ом не показано:

1. **Имя канала в отказе.** Отказ undo или другой операции Canvas может дойти до человека как «layout.apply failed: …» (`src/renderer/canvas/history.ts`, около 949; `useLayout.ts`, около 112).
2. **id вместо имени.** Session без заголовка стоит в Trash под своим id (`src/renderer/canvas/overlays/TrashPopover.tsx`, `entry.title ?? entry.nodeId`). Отказ вернуть картинку говорит «An image file <id>.png exists again» (`src/main/layout/trash.ts`, около 324).
3. **Картинка не возвращается.** После короткого обрыва связи с Linked machine Node картинки так и показывает «Image not available: the Linked machine is not reachable», хотя связь уже есть (`src/renderer/canvas/nodes/ImageNode.tsx`, `failed`).

## Что делаем

- **1.** Человек читает причину без имени канала. Те же слова в консоли могут остаться.
- **2.** Node без заголовка назван видом («Session without a title» или как такой Node назван на Canvas); id человеку не показан ни в строке, ни в tooltip-е. Отказ о картинке говорит, что делать, без имени файла.
- **3.** Когда Linked machine снова доступна, картинка загружается сама. Без опроса по таймеру, если о возврате связи окно и так узнаёт. Остальные причины («Image too large», файла нет) ведут себя как сейчас.

## Готово, когда

- [ ] Test-ы на три пункта, красные без исправления.
- [ ] Прежние test-ы Canvas, Trash и картинок зелёные, mutant-ы красные. Страницы docs/features говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/history.ts`, `src/renderer/canvas/useLayout.ts`
- `src/renderer/canvas/overlays/TrashPopover.tsx`, `src/main/layout/trash.ts`
- `src/renderer/canvas/nodes/ImageNode.tsx`
