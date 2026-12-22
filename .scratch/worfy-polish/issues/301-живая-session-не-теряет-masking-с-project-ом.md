# 301 — Живая Session не теряет Masking вместе с Project-ом

Type: task
Status: done 2026-12-22T21:15Z
PR: #3293
Branch: worfy-polish/301
Blocked by: 296
Source: review PR #3285 (worfy-polish/296), 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

Masking Session-а берётся из настроек Project-а, к которому относится её папка. Project-а не стало — Masking молча
выключается, а Session работает дальше и отправляет настоящие значения:

- «Remove from list» (`projectsRemove`, `src/main/ipc/projects.ts`) не закрывает ни одной Session-и.
- «Remove project…» (`closeInside`, `src/main/projects/remove.ts`) закрывает Session-ы по пути. Session в git worktree
  вне корня остаётся открытой, хотя `docs/features/projects.md` обещает закрыть Session-ы Project-а.
- После рестарта worfy папка удалённого worktree, которая осталась или создана заново без git, ни к какому Project-у не
  относится, а Resume в ней разрешён (`resumeVerdict`, `src/main/agent/resume.ts`): прежняя Session идёт без Masking.

## Что делаем

1. `closeInside` находит Session-ы Project-а через `projectOfFolder`, а не по пути. Session-ы вложенных Project-ов, как и
   сейчас, остаются.
2. Живая Session, для которой Project уже находился, держит последние прочитанные настройки Masking до своего конца,
   когда Project-а в списке больше нет. Правки настроек живого Project-а действуют, как раньше, со следующего сообщения.
3. Resume Session-и, у которой есть таблица Masking, в папке без Project-а: уровень Masking — тот, что worfy даёт новому
   Project-у по умолчанию, а не «выключено». Если default выключен, поведение прежнее.

Чужой репозиторий на месте удалённого worktree прежних настроек не получает: это правило 296 остаётся.

## Готово, когда

- [ ] Contract test: «Remove project…» закрывает Session в worktree вне корня; Session чужого репозитория и вложенного Project-а живы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects-remove.test.ts --repeats 9` exit 0 · mac - · 886f185e7bcdd57d154a4cd42f79e30154f6bfdc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects-remove.test.ts --repeats 9` exit 0 · mac - · 8e090d2f6f578b14b5589003cf4fa936afc052a2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects-remove.test.ts --repeats 9` exit 0 · mac - · 93433dcc1589c198f0a3d6594c2fcf87aeb35efa
- [ ] Contract test: после «Remove from list» следующее сообщение живой Session-и маскируется прежними настройками и словами.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts --repeats 9` exit 0 · mac - · 886f185e7bcdd57d154a4cd42f79e30154f6bfdc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts --repeats 9` exit 0 · mac - · 8e090d2f6f578b14b5589003cf4fa936afc052a2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts --repeats 9` exit 0 · mac - · 93433dcc1589c198f0a3d6594c2fcf87aeb35efa
- [ ] Contract test: Resume Session-и с таблицей Masking в папке без Project-а маскирует; Session без таблицы ведёт себя, как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts --repeats 9` exit 0 · mac - · 886f185e7bcdd57d154a4cd42f79e30154f6bfdc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts --repeats 9` exit 0 · mac - · 8e090d2f6f578b14b5589003cf4fa936afc052a2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts --repeats 9` exit 0 · mac - · 93433dcc1589c198f0a3d6594c2fcf87aeb35efa
- [ ] Contract test: в папке, где теперь другой репозиторий, прежние настройки не действуют.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts --repeats 9` exit 0 · mac - · 886f185e7bcdd57d154a4cd42f79e30154f6bfdc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts --repeats 9` exit 0 · mac - · 8e090d2f6f578b14b5589003cf4fa936afc052a2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-project-gone.test.ts --repeats 9` exit 0 · mac - · 93433dcc1589c198f0a3d6594c2fcf87aeb35efa
- [ ] Mutant-ы (поиск по пути; настройки не держатся; default не берётся) — test-ы красные.
  - evidence: test-run pass · `python3 mut.py` 16 mutants, each run of the tests exit 1 · mac - · 886f185e7bcdd57d154a4cd42f79e30154f6bfdc
  - evidence: test-run pass · `python3 mut.py; python3 mut2.py` 27 mutants, each run of the tests exit 1 · mac - · 8e090d2f6f578b14b5589003cf4fa936afc052a2
  - evidence: test-run pass · `python3 mut.py; python3 mut2.py; python3 mut3.py` 31 mutants, each run of the tests exit 1 · mac - · 93433dcc1589c198f0a3d6594c2fcf87aeb35efa
- [ ] `docs/features/masking.md` и `docs/features/projects.md` говорят то, что происходит.
  - evidence: commit pass · worfy-polish/301: a live Session keeps its Masking when its Project leaves the list · - - · 886f185e7bcdd57d154a4cd42f79e30154f6bfdc
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3290 · - - · 46af43f177b675a45fd91136cdcf6d025939be43

## Где в коде

- `src/main/projects/remove.ts` — `closeInside`
- `src/main/agent/app-registry.ts` — `appSessionMasking`
- `src/main/projects/project-of-folder.ts`
- `src/main/agent/resume.ts`
- `src/main/masking/store.ts`

## Итог

- «Remove project…» ищет Session-ы Project-а через `projectOfFolder`: закрывается и Session в git worktree вне корня, и
  та, чей worktree уже удалён. Session-ы вложенного Project-а со своим Profile (и его worktree) и чужого репозитория
  остаются.
- Живая Session помнит, какому Project-у принадлежала (`MaskingMemory` в её `SessionMasker`), и маскируется дальше, когда
  он ушёл из списка. Project запоминается на старте Session-а, до первого сообщения.
- Resume Session-и с таблицей в папке без Project-а — по `DEFAULT_MASKING`, без своих слов: чьи они были, после рестарта
  неизвестно. Default «выключено» или таблицы нет — Masking нет, как раньше.

Решения по местам, которые Ticket оставил:

- **«Последние настройки» — те, что лежат на диске, а не прочитанные при последнем сообщении.** Помнится id Project-а, а не
  копия: «Remove from list» и «Remove project…» оставляют папку данных и слова. Правка после последнего сообщения,
  например новое слово, действует; выключенный перед удалением Masking тоже остаётся выключенным.
- **Project добавили снова** — Session идёт по настройкам того, что в списке. Id считается из пути, поэтому он прежний.
- **Где живут и когда исчезают**: в masker-е одной Session-и, вместе с ней. Вторая Session в той же папке их не получает.
- **Restart, смена модели, ошибка с новым процессом** — та же Session и тот же masker, память цела. Новая Session (Resume,
  Continue, relaunch Orchestrator-а) начинает с пустой памятью; при таблице без Project-а её закрывает пункт 3.
- **Снаружи есть другой Project из списка** (удалили вложенный): Session маскируется по обоим, категории и слова
  складываются, shield показывает более сильный из двух уровней. Иначе Off внешнего Project-а молча выключил бы Masking.
  Порядок не важен: worktree можно удалить до или после вложенного Project-а, а потом убрать и внешний.
- **Память о worktree у Session-и своя.** Поиск прежнего Project-а не пишет в общую память `project-of-folder.ts`: иначе
  после удаления worktree внешний Project терялся бы для всех (review PR #3290, раунд 1). Своя память и главнее: общая
  после ухода вложенного Project-а называет внешний, и вернувшийся в список вложенный иначе не нашёлся бы (раунд 2).
- **«Remove project…» закрывает и по пути**: папка Session-и может быть ссылкой внутри корня, которая ведёт наружу.
  Session-ы вложенного Project-а, который остаётся, не трогаются.
- **Чужой репозиторий на месте удалённого worktree** прежних настроек не получает; если он сам Project, действуют его.
- **Codex** идёт тем же путём, test-ы на обоих Vendor-ах. **Linked machine** — тоже: сообщение проходит через ту же
  Session, а события для неё маскируются с той же памятью. Текст закрытой Session-и с таблицей — по default-у.
- «Always mask» у Session-и без Project-а по-прежнему отказывает: список слов некому дать.

Правились два файла вне «Где в коде», с согласия Orchestrator-а: `src/main/agent/session/masking.ts` и
`src/main/agent/client-events.ts`. `settings(cwd)` получал только папку, а по папке Session-ы не различить: настройки
достались бы соседней. `src/main/agent/resume.ts` и `src/main/masking/store.ts` менять не пришлось.

Кто читает настройки Masking: с памятью — `SessionMasker` (`settingsNow`, `projectSettings`) и `linkedMasking`; закрытая
Session — `maskerOf`, только признак таблицы. По одной папке остались `inProject` (спрашивает, есть ли Project) и история
для Linked machine (`src/main/ipc/claude-home.ts`, `src/main/ipc/bindings.ts`): корень там на каждом чтении проверяется
по списку, без Project-а чтение отказывает.

Не сделано: копия «Fork from here» начинает без таблицы, поэтому в папке без Project-а она не маскируется.

gate fast не запускался: полный run делает CI. Собранное приложение локально не открывалось.
