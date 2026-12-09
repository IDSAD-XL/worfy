# 04: Канал чтения Epic-а и материалы — текст spec-а и Ticket-ов, ссылки, ADR-NNNN, папка Epic-а, watch

Type: task
Status: done 2026-12-09T01:51Z
PR: #2811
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/epic-materials.test.ts` exit 0 · mac - · 716e0bc70cfcfcb77b453005d2d91a9fe273c822
  - evidence: review pass · PR #2811 · - - · fc855f75196b272ca53ba70c1be3670cc1b8c40d
- [ ] Contract test: в Full mode канал отдаёт текст spec-а из commit-а main, изменённый checkout не виден.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-read.test.ts` exit 0 · mac - · 716e0bc70cfcfcb77b453005d2d91a9fe273c822
  - evidence: review pass · PR #2811 · - - · fc855f75196b272ca53ba70c1be3670cc1b8c40d
- [ ] Contract test: в Silent mode канал читает Workflow folder; Epic без `spec.md` — пустая часть, не ошибка.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-read.test.ts` exit 0 · mac - · 716e0bc70cfcfcb77b453005d2d91a9fe273c822
  - evidence: review pass · PR #2811 · - - · fc855f75196b272ca53ba70c1be3670cc1b8c40d
- [ ] Contract test: путь вне корня Ticket-ов и Workflow folder — отказ; после чтения в репозитории и Workflow folder
      ни одного нового или изменённого файла.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-read.test.ts` exit 0 · mac - · 716e0bc70cfcfcb77b453005d2d91a9fe273c822
  - evidence: review pass · PR #2811 · - - · fc855f75196b272ca53ba70c1be3670cc1b8c40d
- [ ] Contract test: watch открытого обзора сообщает о смене файла папки Epic-а вне `spec.md` и `issues/`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-read.test.ts` exit 0 · mac - · 716e0bc70cfcfcb77b453005d2d91a9fe273c822
  - evidence: review pass · PR #2811 · - - · fc855f75196b272ca53ba70c1be3670cc1b8c40d
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/48188343167/job/147952207139 · ci - · fc855f75196b272ca53ba70c1be3670cc1b8c40d

## Итог

Канал — домен `epic` (`src/shared/ipc/epic.ts`, обработчик `src/main/ipc/epic.ts`), все вызовы `project` и `read`:
на Linked machine чтение идёт на Machine Project-а, как у `tickets.read`. Регистрация — сама, через `import.meta.glob`:
`src/main/ipc/index.ts`, `src/preload/index.ts` и `channels.ts` не тронуты.

- **`epic.read`** — модель обзора Ticket-а 02 (`epicOverview`), текст `spec.md` и материалы. Факты Epic-а и Ticket-ов —
  модель workflow, которую уже держит hub (`workflowHub.model`), второго reader-а нет. Тексты — из того же источника:
  в Full mode — commit main, на котором прочитана модель (`model.source.sha`), через git objects (`refTree`); в
  Silent mode — Workflow folder с диска. Время результата: commit, последний менявший файл Ticket-а (новый
  `changedAt` у `refTree`), или mtime. Spec больше 1 МБ — отказ, как у `tickets.read`; Ticket больше 1 МБ остаётся без
  результата. Epic без `spec.md` — `spec: null` и `missing: ['spec']`, не ошибка.
- **Полный текст одного Ticket-а** — существующий `tickets.read`: он читает из того же источника, нового вызова нет.
- **`epic.material`** — текст одного материала (текстовые файлы, до 1 МБ) из того же источника; путь вне границы —
  отказ без чтения.
- **`epic.watch` / `epic.unwatch` / событие `epic.changed`** — подписка окна на время, пока обзор открыт; уходит вместе
  с окном (`ClientHolders`). В Full mode событие — смена commit-а main (`onMainRefMoved`). С диска — `LinkSafeWatch` на
  всю папку Epic-а и на папку каждого найденного материала вне её, только на сам файл; при смене `spec.md` или
  `issues/*.md` набор папок считается заново, новые watch встают до закрытия старых.
- **Разбор материалов** — чистый модуль `src/shared/workflow/epic-materials.ts`: ссылки markdown (inline, картинки,
  reference) вне блоков и спанов кода, от папки самого файла; `ADR-NNNN` → `<Workflow folder>/docs/adr/NNNN-*.md`
  (корень Project-а в Full mode); черновики и разборы критика — `docs/product/` или `<Workflow folder>/product/`
  (`productFolder`); вид — draft, critic, adr, note, prototype, image, pdf, epic-file; остальные файлы папки Epic-а.
- **Граница чтения** — корень Ticket-ов и Workflow folder. Сначала по тексту пути: `../` мимо, `%2e%2e`, путь с
  диском или UNC на POSIX, `C:x`, `file:` — «not found» без обращения к диску. Потом на диске — `resolveProjectFile`
  против `workflowPlaces` (symlink наружу — «not found»); в commit-е symlink не файл. В Silent mode репозиторий вне
  границы: ссылка в код Project-а — «not found».
- Модель и GitHub не вызываются: PR — из строк `PR:` модели Ticket-а 02.

Test-ы: `test/unit/epic-materials.test.ts` (17), `test/contract/epic-read.test.ts` (10). В `test/unit/link-access.test.ts`
добавлены четыре новых вызова в список чтения. Mutant-ы, каждый красный: граница всегда «внутри» (4 unit test-а),
Full mode читает диск вместо commit-а (3 contract test-а), watch папки Epic-а ничего не сообщает (1), без
раскодирования `%2e%2e` (2 unit test-а), watch папки материала сообщает о соседних файлах (1).

Раунд 2 (review PR #2811): `epic.watch`, `epic.unwatch` и уход окна по одному окну, Project-у и Epic-у идут по
очереди, а watch, открытый после закрытия записи, закрывается сразу — ни один `LinkSafeWatch` не остаётся без
владельца (3 test-а со счётчиками start/close). `epic.material` отказывает файлу с байтом NUL в первых 8000 байтах,
какое бы ни было расширение. `changedAt` идёт только по первым родителям: результат влитого Ticket-а датируется
commit-ом, который принёс его в main, а не commit-ом ветки.

`src/main/workflow/main-ref.ts` получил `CommitTree` (`files`, `changedAt`) — тип возврата `refTree`; интерфейс
`RepoTree` не менялся. Вне раздела «Где в коде» — только `test/unit/link-access.test.ts`: test требует, чтобы каждый
вызов `project` был в списке чтения или записи.
