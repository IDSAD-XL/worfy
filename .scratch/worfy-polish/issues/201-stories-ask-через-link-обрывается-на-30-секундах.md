# 201 — `stories.ask` через Link обрывается на 30 секундах

Type: bug
Status: done 2026-12-04T13:33Z
PR: #2583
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/line-question.test.tsx test/unit/story-ask.test.ts test/contract/stories-handler.test.ts` exit 0 (before the fix exit 1, 6 failed) · mac - · d89a48f71abe03d45a0b7015f84242fbb709246f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/story-ask.test.ts test/unit/line-question.test.tsx test/contract/stories-handler.test.ts` exit 0 (review round 1: bound of 20 kept ends, StrictMode) · mac - · 298c36f53bb825dd20d28ebc121ed0e0a145df03
  - evidence: review pass · PR #2583 · - - · 11ef5bfc7a4c21c38a70de8a257a38ea703fb803
- [ ] Связь пропала: ошибка словами, текст остаётся. Stop после timeout-а останавливает вопрос. Test-ы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/line-question.test.tsx test/unit/story-ask.test.ts` exit 0 · mac - · d89a48f71abe03d45a0b7015f84242fbb709246f
  - evidence: review pass · PR #2583 · - - · 11ef5bfc7a4c21c38a70de8a257a38ea703fb803
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint`, `pnpm typecheck` and the 25 unit and contract test files of stories and linked, exit 0 each · mac - · d89a48f71abe03d45a0b7015f84242fbb709246f
  - evidence: test-run pass · `pnpm typecheck`, `pnpm lint` and the 3 touched test files, exit 0 each (review round 1) · mac - · 298c36f53bb825dd20d28ebc121ed0e0a145df03
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47329593382/job/145038159173 · ci - · 11ef5bfc7a4c21c38a70de8a257a38ea703fb803
- [ ] (вручную) Сделай: в Stable worfy открой Project другой машины, в Code story задай вопрос к строке, ответ на который
  идёт дольше 30 секунд → Должно быть: ответ показан под строкой, ошибки «did not answer in time» нет.
  - needs: mac stable
  - check: ../checks/201-4.json

## Итог

**Что сделано.** У `stories.ask` новое поле `follow: true` (`src/shared/ipc/stories.ts:282`): вопрос модели не задаётся,
вызов отвечает концом вопроса, заданного раньше под тем же `questionId`. `StoryAsker.follow` (`src/main/stories/ask.ts:325`)
отдаёт тот же `Promise`, что и идущий `ask()`; после конца — то, чем вопрос кончился (main помнит концы последних
`ASK_ENDED_KEPT = 20` вопросов); неизвестный id — `null`, и handler (`src/main/ipc/stories.ts:467`) отвечает `failed` со
словами «not known here … Ask it again», ничего не читая и не спрашивая. Окно (`src/renderer/stories/LineQuestion.tsx:83`)
на «did not answer in time» (`LINK_NO_ANSWER`) повторяет вызов с `follow`, пока поле на экране; полоса и строки агента
остаются, Stop идёт тем же `stories.stop` по `questionId`, и `follow` отвечает `stopped`. На «is unreachable»
(`LINK_UNREACHABLE`, новый шаблон в `src/shared/ipc/linked.ts`) поле возвращается с текстом вопроса, над ним строка
«The connection to <Machine> was lost, and the answer did not come. Ask again when <Machine> is back.» Timeout Link-а не
менялся.

**Решения, где тикет молчит:**
- Ждать тот же вопрос — повтором `stories.ask` с `follow`, а не новым каналом с событием конца, как у сборки: новый канал
  потребовал бы правки `test/unit/link-access.test.ts` вне следа. Повтор с `follow` возвращается до чтения gh, git и
  workflow model, и второй вопрос модели не задаётся даже при гонке с концом вопроса.
- Сколько ждать — без предела: окно ждёт, пока поле на экране, по 30 s на вызов. Linked machine, которая держит связь, но
  не отвечает, оставит полосу «отвечает» (Stop тогда тоже ждёт ответа связи).
- «Ошибка словами» — английский текст окна, как прочие причины от main; `labels.json` (язык story) вне следа и не тронут.
- Неизвестный main-у `questionId` (Linked machine перезапущена, или прошло больше 20 вопросов) — обычная ошибка `failed`
  со своей причиной, текст вопроса не сохраняется.
- Linked machine старой сборки не знает `follow` и задаст вопрос под тем же id заново, если первый уже кончился. Две
  Machine владельца обычно одной сборки; проверки версии нет.
- Test-ы окна — в `test/unit/line-question.test.tsx`, где живут test-ы `LineQuestion`; в следе назван
  `test/unit/story-view.test.tsx`, его не трогал.
- `story-build.ts` и `one-shot.ts` не менялись: образец 186 прочитан, общего кода не понадобилось.
- Страница `docs/features/code-stories.md` дополнена (вопрос на Linked machine); перевод — по общему правилу, не здесь.

Проверки (commit d89a48f71):
- красный test сначала: `node scripts/vitest-electron.mjs test/unit/story-ask.test.ts test/unit/line-question.test.tsx
  test/contract/stories-handler.test.ts` — exit 1, 6 failed: окно показывало «stories.ask: Mini did not answer in time»,
  у `StoryAsker` не было `follow`, contract test вызова с `follow` не дождался ответа (timeout 45 s).
- после правки те же файлы — exit 0 (40 passed); 25 файлов unit и contract test-ов stories и linked — exit 0, 420 passed,
  1 skipped. `pnpm typecheck` — exit 0; `pnpm lint` (с evidence-check --changed) — exit 0. gate fast не запускался (бриф):
  весь набор — CI.
- 8 мутантов, каждый красный: нет проверки, что поле на экране; повтор без `follow`; повтор один раз вместо цикла;
  «unreachable» как обычная ошибка; `follow` не берёт идущий вопрос; конец вопроса не запоминается; граница 20 на один
  больше; handler не смотрит на `follow`.
- Review, раунд 1 (commit 298c36f53): test-ы держат границу 20 сохранённых концов с обеих сторон (самый старый из 20 ещё
  отвечает, 21-й — нет) и двойной mount React StrictMode (окно повторяет после каждого «did not answer in time»). Мутанты
  «хранится 1», «хранится 19» и «mount effect не ставит `live`» — красные. Те же 3 test-файла, `pnpm typecheck`,
  `pnpm lint` — exit 0.
- Не проверено: две настоящие Machine (ручной пункт — владельцу); `ci-ok` на head PR ждёт Orchestrator.
