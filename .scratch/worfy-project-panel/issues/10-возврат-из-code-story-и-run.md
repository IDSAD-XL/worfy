# 10: Возврат из Code story и Run туда, откуда их открыли

Type: task
Status: claimed 2026-12-04T18:07Z
Branch: worfy-project-panel/10
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Решено советником» («Старт» — «Code story и Run, открытые из
разговора или панели, по Esc возвращают туда, откуда их открыли»); «Решения по реализации» («Модули» → окно, возврат
из Code story и Run); история 5; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Code story открывается `src/renderer/stories/open.ts`, Run — `src/renderer/flight-recorder/open.ts`; вид окна —
  `src/renderer/session/navigation.ts`.
- Когда окно открывается на разговоре Orchestrator-а, Code story и Run чаще открываются оттуда, а не с Canvas.

## Что строить

1. Вид, из которого открыли Code story или Run (разговор Session, панель Project-а, Canvas, другой вид), запоминается
   при открытии.
2. Esc в Code story и в Run возвращает в этот вид, к той же Session и той же вкладке панели.
3. Открытые не из worfy (уведомление, Command palette) — возвращают туда же, куда сейчас.

## Где в коде

- `src/renderer/stories/open.ts`, `src/renderer/stories/StoryView.tsx`
- `src/renderer/flight-recorder/open.ts`, `src/renderer/flight-recorder/RunsView.tsx`
- `src/renderer/session/navigation.ts`
- `test/unit/view-return.test.ts` (новый)

## Готово, когда

- [ ] Test: Code story, открытая из разговора Session, по Esc возвращает в эту Session; открытая с Canvas — на Canvas.
- [ ] Test: Run, открытый из разговора, по Esc возвращает в разговор.
- [ ] Test: открытые из Command palette и уведомления ведут себя как раньше.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
