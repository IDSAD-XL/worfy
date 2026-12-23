# 319 — Потерянный ответ Linked machine не показан как «не отправлено»

Type: task
Status: claimed 2026-12-23T04:40Z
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

- [ ] Test на каждое из пяти мест: при потерянном ответе экран не говорит, что не отправлено; при обычном отказе — как сейчас.
- [ ] Contract test: связь рвётся после доставки `agent.send`; на другой стороне одно сообщение, поле показывает новую строку.
- [ ] Одно правило и один текст на все места, без копий regexp.
- [ ] После перезагрузки окна черновик не выглядит ни разу не отправленным, или в «Итоге» сказано, почему это оставлено.
- [ ] `docs/features/link.md` обновлён. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/ipc/linked.ts` — `LINK_LOST_ANSWER`
- `src/renderer/session/MessageInput.tsx` и места выше
