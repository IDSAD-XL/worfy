# 201 — `stories.ask` через Link обрывается на 30 секундах

Type: bug
Status: claimed 2026-12-04T11:34Z
Branch: worfy-polish/201
Blocked by: None — can start immediately
Source: решение владельца 2026-12-03 (Q10, «да»); найдено при worfy-polish 186 — тот же дефект у `stories.make` и `stories.build`.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Вопрос к строке Code story (`src/renderer/stories/LineQuestion.tsx:66`, канал `stories.ask`) держит один invoke весь
  ответ модели. На Linked machine вызов обрывается через `CALL_TIMEOUT_MS = 30_000` (`src/main/link/connection.ts:13`) с
  «did not answer in time», хотя ответ там готовится дальше и теряется для окна.
- worfy-polish 186 (PR #2540) починил так `stories.make` и `stories.build`: окно идёт за уже идущей работой.

## Что строить

1. Ответ «did not answer in time» при живой связи не показывается ошибкой: окно ждёт тот же вопрос по `questionId` и
   показывает его ответ, когда он готов. Остановка (Stop) действует и тогда.
2. Связь действительно пропала — ошибка словами, текст вопроса остаётся в поле.
3. Timeout Link-а не поднимается. Второй вопрос модели не задаётся.

## Где в коде

- `src/renderer/stories/LineQuestion.tsx`, `src/main/ipc/stories.ts`, `src/shared/ipc/stories.ts`, `src/main/stories/ask.ts`, `src/main/stories/one-shot.ts`
- `src/renderer/stories/story-build.ts` — образец worfy-polish 186
- `src/shared/ipc/linked.ts` — `LINK_NO_ANSWER`
- `test/unit/story-ask.test.ts`, `test/unit/story-view.test.tsx`, `test/contract/stories-handler.test.ts`, `test/contract/linked-ipc.test.ts`
- `docs/features/code-stories.md`
- `.scratch/worfy-polish/issues/201-stories-ask-через-link-обрывается-на-30-секундах.md`
- `.scratch/worfy-polish/stories/201-stories-ask-через-link-обрывается-на-30-секундах.md`

## Готово, когда

- [ ] Test, красный до правки: вызов `stories.ask` ответил «did not answer in time», ответ модели пришёл позже — он показан,
  второго вопроса нет.
- [ ] Связь пропала: ошибка словами, текст остаётся. Stop после timeout-а останавливает вопрос. Test-ы.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) Сделай: в Stable worfy открой Project другой машины, в Code story задай вопрос к строке, ответ на который
  идёт дольше 30 секунд → Должно быть: ответ показан под строкой, ошибки «did not answer in time» нет.
  - needs: mac stable
