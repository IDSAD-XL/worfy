# 12 — строка Needs you открывает карточку своего запроса, а не первого запроса Session

Type: task
Status: claimed 2026-12-13T12:56Z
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
- [ ] Test проверяет карточку, которую видит человек; ни один существующий test не изменён; остальные test-ы файла и
      `test/unit/project-panel-resume.test.tsx` зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/project-panel-needs-you.test.tsx` — критерий 1 (extend: блок `:289`; образец `:314`)
- `test/unit/project-panel-resume.test.tsx` — критерий 2 (без изменений)

## Где в коде

- `src/renderer/project-panel/NeedsYou.tsx` — `SessionRequest` (`:78`, поиск запроса `:82`).
- `test/unit/project-panel-needs-you.test.tsx` — `permission` (`:70`), `permissionRequest` (`:89`), `mount` (`:195`), блок `:289`, образец `:314`.
