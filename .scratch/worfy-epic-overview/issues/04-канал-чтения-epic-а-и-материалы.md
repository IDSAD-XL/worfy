# 04: Канал чтения Epic-а и материалы — текст spec-а и Ticket-ов, ссылки, ADR-NNNN, папка Epic-а, watch

Type: task
Status: claimed 2026-12-08T22:03Z
Branch: worfy-epic-overview/04
Blocked by: 02
Source: [spec.md](../spec.md), «Ticket-ы», 4; «Решение», 3 (Materials) и 6; «Решено советником» («Источник чтения»,
«Где лежат материалы», «Ссылки», «Обновление», «Linked machine»); «Решения по реализации» («Канал чтения Epic-а»,
«Материалы»); «Решения по test-ам», Seam 2; истории 1, 5, 17, 19, 21; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Текст spec-а не отдаёт ни один канал: reader берёт из spec-а только заголовок (`src/main/workflow/reader.ts:545-547`);
  `docs.read` отдаёт только `HANDOFF.md` и ADR (`src/shared/ipc/docs.ts`, `src/main/ipc/docs.ts`); `tickets.read` —
  только файлы Ticket-ов (`src/shared/ipc/tickets.ts:12-25`, `src/main/ipc/tickets.ts`).
- Граница чтения — `workflowPlaces` (`src/main/ipc/shell.ts`, его зовёт `src/main/ipc/tickets.ts:60`): корень Project-а,
  корень Ticket-ов, Workflow folder.
- Full mode читает один commit main (`src/main/workflow/main-ref.ts`, ADR-0107), Silent mode — Workflow folder с диска
  (`main-ref.ts:12`).
- Watch корня Ticket-ов видит в папке Epic-а только `spec.md`, `map.md`, `story.md`, `issues/` и `stories/`
  (`src/main/workflow/watch.ts:207-208`); остальные материалы событий не дают.
- Ссылки `tickets.read` считаются от папки самого файла; у `HANDOFF.md` и ADR — от корня Project-а, и в Silent mode такая
  ссылка ведёт мимо.

## Что строить

1. **Канал чтения Epic-а** (имя — предложение: `epic.read`, use `read`): по `projectId` и имени Epic-а отдаёт модель
   Ticket-а 02 и текст spec-а из того же источника, что reader workflow (commit main в Full mode, диск в Silent mode).
   Полный текст одного Ticket-а — отдельным вызовом (для раскрытия на месте). Файл больше 1 МБ — отказ, как у
   `tickets.read`.
2. **Материалы** (чистый разбор плюс чтение):
   - ссылки markdown из spec-а и Ticket-ов считаются от папки самого файла; абсолютный путь принимается только внутри
     корня Ticket-ов и Workflow folder;
   - `ADR-NNNN` находится как `docs/adr/NNNN-*.md` (Full mode) или `<Workflow folder>/docs/adr/NNNN-*.md` (Silent mode);
   - черновик Product Session, разбор критика и прототипы — `docs/product/` или `<Workflow folder>/product/`, по строкам
     `Source:` и `Critic:`;
   - остальные файлы папки Epic-а;
   - вид материала: черновик, разбор критика, ADR, заметка, прототип, картинка, PDF, файл папки Epic-а;
   - ссылка мимо границы чтения или на несуществующий файл — материал «not found», без чтения.
3. **Watch** за материалами открытого обзора: подписка на время, пока обзор открыт; в Full mode — по смене commit-а main.
4. **Linked machine:** чтение идёт на Machine Project-а (как `tickets.read`).
5. Обзор не вызывает модель и не ходит в GitHub: номера PR — из строк `PR:`.

## Где в коде

- `src/shared/ipc/epic.ts`, `src/main/ipc/epic.ts` — новые (имена — предложение); `src/shared/ipc/channels.ts`,
  `src/main/ipc/index.ts`, `src/preload/index.ts` — регистрация канала
- `src/main/ipc/shell.ts` (`workflowPlaces`, `resolveProjectFile`), `src/main/ipc/tickets.ts`, `src/main/ipc/docs.ts`
- `src/main/workflow/reader.ts`, `src/main/workflow/main-ref.ts`, `src/main/workflow/watch.ts`
- `src/shared/workflow/epic-materials.ts` — новый, разбор ссылок и `ADR-NNNN` (имя — предложение)
- `test/unit/epic-materials.test.ts`, `test/contract/epic-read.test.ts` — новые
- `test/contract/tickets-read.test.ts`, `test/contract/workflow-reader.test.ts`, `test/contract/workflow-watch-links.test.ts`
  — прогнать, править только если меняется их поведение

## Test-ы

- Unit test-ы Seam 2: ссылки от папки файла, `ADR-NNNN` в обоих режимах, абсолютный путь внутри и вне границы, места
  материалов в Silent mode, «not found».
- Contract test-ы канала: Full mode читает commit main, а не рабочее дерево (файл в checkout изменён — канал отдаёт
  версию main); Silent mode читает Workflow folder; файл вне границы — отказ; канал ничего не пишет в репозиторий и в
  Workflow folder; watch даёт событие при смене материала открытого обзора.

## Готово, когда

- [ ] Unit test-ы разбора материалов: ссылки от папки файла, `ADR-NNNN`, граница чтения, места в Silent mode.
- [ ] Contract test: в Full mode канал отдаёт текст spec-а из commit-а main, изменённый checkout не виден.
- [ ] Contract test: в Silent mode канал читает Workflow folder; Epic без `spec.md` — пустая часть, не ошибка.
- [ ] Contract test: путь вне корня Ticket-ов и Workflow folder — отказ; после чтения в репозитории и Workflow folder
      ни одного нового или изменённого файла.
- [ ] Contract test: watch открытого обзора сообщает о смене файла папки Epic-а вне `spec.md` и `issues/`.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
