# 270 — Меню Modes само говорит, почему Auto-approval нельзя включить

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: worfy-polish/270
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/modes-menu.test.tsx --repeats 9` exit 0 · mac - · d3c6a08ff996e6b40a679a4f3855ad83c8ae9da6
  - evidence: review pass · PR #3243 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: причины нет — лишней строки в меню нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/modes-menu.test.tsx --repeats 9` exit 0 · mac - · d3c6a08ff996e6b40a679a4f3855ad83c8ae9da6
  - evidence: review pass · PR #3243 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] `docs/features/orchestrator-modes.md` говорит, где видна причина.
  - evidence: commit pass · worfy-polish/270: the Modes menu says why Auto-approval cannot be chosen · - - · d3c6a08ff996e6b40a679a4f3855ad83c8ae9da6
  - evidence: review pass · PR #3243 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] gate fast зелёный; CI PR-а зелёный.

## Где в коде

- `src/renderer/session/composer/Modes.tsx` — группа Auto-approval
- `src/renderer/session/modes/auto-approval.ts` — `blockedTitle`, `blockedHereTitle`
- `docs/features/orchestrator-modes.md`

## Итог

Когда позиции Auto-approval недоступны, под заголовком группы стоит текст: что мешает и что сделать. Для debugging port-а:
«worfy runs with a debugging port open (--remote-debugging-port). Restart worfy without it to choose Shadow or On. The
saved mode, On, applies again then.» В окне на Linked machine текст говорит, на какой Machine перезапустить worfy.
Read-only доступ, ошибка чтения и само чтение показаны тем же текстом, что в tooltip-е. Tooltip-ы прежние. Каждая
позиция ссылается на текст через `aria-describedby`. Длинный текст переносится по ширине меню (note kit-а).

gate fast не запускался: полный прогон делает CI (`ci-ok`). Перенос в собранном приложении проверяет
`test/e2e/auto-approve.spec.ts` в CI; локально e2e не запускался.
