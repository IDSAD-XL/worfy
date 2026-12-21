# 12 — строка Needs you открывает карточку своего запроса, а не первого запроса Session

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S25-M8

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `d2e77091b` раздел Needs you в панели Project-а (что ждёт ответа человека) рисует открытый запрос Session —
вопрос или разрешение — карточкой Session (`SessionRequest`, `src/renderer/project-panel/NeedsYou.tsx:78`). Запрос он ищет
в журнале событий Session по своему id:
`if ((event.type === 'question_request' || event.type === 'permission_request') && event.requestId === requestId) return event`
(`:82`).

Выживший mutant S25-M8: `&& event.requestId === requestId` удалено. Строка про запрос r2 рисует карточку первого
запроса в журнале Session (r1): человек отвечает на r1 или видит уже отвеченную карточку вместо той, что названа в
строке. Test-ы файла держат в Session один запрос.

## Что делаем

Добавить test в `test/unit/project-panel-needs-you.test.tsx`, блок «Answer and Allow: the Session's own card, by its own
channels» (`:289`), рядом с test-ом разрешения (`:314`, его форма — образец). Helper-ы: `permission` (`:70`, Ask с
`requestId`), `permissionRequest` (`:89`, событие с командой `git push origin main`), `mount` (`:195`).

1. `answers['agent.requests'] = () => ({ requests: [{ ...permissionRequest('r1'), input: { command: 'ls' } }, { ...permissionRequest('r2'), input: { command: 'rm -rf build' } }] })`.
2. `mount([permission('s-2', 'r2')])`.
3. В `permission-card` раздела `permission-input` — `rm -rf build`, не `ls`.

С mutant-ом в карточке `ls`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/project-panel-needs-you.test.tsx`: с mutant-ом «удалено `&& event.requestId === requestId`»
      (`src/renderer/project-panel/NeedsYou.tsx:82`) красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx`), снимает
      mutant (`git checkout -- src/renderer/project-panel/NeedsYou.tsx`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 1 with mutant S25-M8 (card shows ls), exit 0 without it · mac - · e18a1a5e1b5a19f5459c11787d6cc0cd6f439206
- [ ] Test проверяет карточку, которую видит человек; ни один существующий test не изменён; остальные test-ы файла и
      `test/unit/project-panel-resume.test.tsx` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx test/unit/project-panel-resume.test.tsx` exit 0 · mac - · e18a1a5e1b5a19f5459c11787d6cc0cd6f439206
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/project-panel-needs-you.test.tsx` — критерий 1 (extend: блок `:289`; образец `:314`)
- `test/unit/project-panel-resume.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/project-panel/NeedsYou.tsx` — `SessionRequest` (`:78`, поиск запроса `:82`).
- `test/unit/project-panel-needs-you.test.tsx` — `permission` (`:70`), `permissionRequest` (`:89`), `mount` (`:195`), блок `:289`, образец `:314`.

## Итог

- Новый test в `test/unit/project-panel-needs-you.test.tsx` (`:330`), в блоке «Answer and Allow: the Session's own card,
  by its own channels»: у Session два открытых запроса разрешения — r1 (`ls`) и r2 (`rm -rf build`), строка Needs you
  только про r2. Карточка должна показать `rm -rf build`, а Allow — уйти в `agent.permission` с `requestId` r2.
- Код верен и сейчас: правки в `src/renderer/project-panel/NeedsYou.tsx` нет. Существующие test-ы не тронуты; файл — 35 passed.
- Mutant S25-M8 (`&& event.requestId === requestId` убрано, `NeedsYou.tsx:82`) — exit 1, красный только новый test
  (в карточке `ls`). Без mutant-а — exit 0.
- Второй mutant `event.requestId !== requestId` — exit 1, красные новый test и ещё пять test-ов файла.
- `test/unit/project-panel-resume.test.tsx` — зелёный; `pnpm typecheck`, `pnpm lint` — exit 0. `ci-ok` на head PR
  не дожидался: его ждёт Orchestrator.
