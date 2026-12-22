# 270 — Меню Modes само говорит, почему Auto-approval нельзя включить

Type: task
Status: open
Blocked by: —
Source: вопрос владельца 2026-12-22 со screenshot-ом меню: «Почему я не могу выбрать "on" для автоапрув?»

Кто: агент. Глубина review — `low`.

## Что происходит

- Пока worfy запущен с debugging port (`--remote-debugging-port`), main держит Auto-approval в Off и отказывает в Shadow
  и On: любая программа на этой машине могла бы включить режим через окно (`src/main/ipc/auto-approve.ts`).
- Меню показывает три недоступные строки со своими обычными подписями («Answer by the Approval policy»). Причина есть
  только в tooltip-е строки (`blockedTitle`, `src/renderer/session/modes/auto-approval.ts`; `title` в `Modes.tsx`).
  Владелец её не увидел и не понял, почему строка не выбирается.

## Что делаем

Когда группа недоступна, причина стоит текстом в самом меню, под заголовком Auto-approval: коротко что мешает и что
сделать («worfy runs with a debugging port open. Restart it without the port to choose Shadow or On.»). То же для
остальных причин `unavailable`: read-only доступ к Linked machine, ошибка чтения. Tooltip остаётся.

## Готово, когда

- [ ] Test: main отвечает `blocked` — текст причины виден в меню без наведения, строки недоступны; сохранённый режим,
      если он не Off, назван.
- [ ] Test: причины нет — лишней строки в меню нет.
- [ ] `docs/features/orchestrator-modes.md` говорит, где видна причина.
- [ ] gate fast зелёный; CI PR-а зелёный.

## Где в коде

- `src/renderer/session/composer/Modes.tsx` — группа Auto-approval
- `src/renderer/session/modes/auto-approval.ts` — `blockedTitle`, `blockedHereTitle`
- `docs/features/orchestrator-modes.md`
