# 0107 — worfy читает workflow из main-ветки, а не из рабочего дерева
Дата: 2026-11-16. Статус: принят.

**Контекст.** До этого решения worfy читал список Epic-ов и Ticket-ов из рабочего дерева основной папки Project-а:
`epic-status --json` без `--ref`, а spec-и, текст Ticket-ов, раздел `## Где в коде`, `HANDOFF.md` и `docs/adr` — с диска.
Папка показывала то, что в ней лежит: её HEAD, её ветку, её отставание и её неотслеживаемые файлы. 2026-11-16 Epic
`worfy-code-stories`, влитый в main (#1888), не появился в worfy: папка отстала от `origin/main` на 4 commit-а (detached
HEAD, неотслеживаемые файлы на пути нового Epic-а мешали fast-forward). Никто в `src/` не делал `git fetch`. Владелец:
«ветка, которую читает worfy, всегда, безусловно, без каких-либо условий отражала правильное состояние»
(`.scratch/worfy-polish/issues/118-список-epic-ов-из-main-а-не-из-папки-project-а.md`).

**Решение.**

1. **Источник правды — main-ветка Project-а.** В режиме Full, когда корень Ticket-ов лежит в git, worfy читает
   commit main-ветки, а не рабочее дерево:
   - `workflow.finish` = `pr-green-ci` (и когда Profile его не называет): `refs/remotes/origin/HEAD`, иначе
     `refs/remotes/origin/<main>` — так же базу выбирает `harness/bin/preflight`;
   - `workflow.finish` = `local-green` (Ticket-ы вливаются локально, без PR): локальная `refs/heads/<main>`, а не
     HEAD папки, — когда папка в detached HEAD или на посторонней ветке. Папка на `<main>` или на ветке Ticket-а
     читается как есть: в `local-green` именно там Harness пишет статус (`ticket claim`), и эта правка ещё не
     закоммичена; чтение одного commit-а прятало бы claim (так ломался demo Getting started);
   - `<main>` — ветка из `worktree.base` Profile-а без `origin/`, иначе `main`.
   Выбор делает `src/main/workflow/main-ref.ts` (`resolveSource`).
2. **Всё видимое — из одного commit-а.** Список — `epic-status --json --ref <sha>`; spec-и, текст Ticket-ов и раздел
   `## Где в коде` (`enrichSnapshot`), текст Ticket-а в его карточке (`tickets.read`), `HANDOFF.md` и ADR (`docs`) —
   из git objects того же commit-а: один `git ls-tree -r -z` нужных папок и один `git cat-file --batch` на чтение, не
   `git show` на файл. Смеси «список из ref, текст с диска» нет: время spec-а — commit, который добавил его в main
   (один `git log --diff-filter=A` на чтение), а не mtime файла в папке; чтение документов, у которого git упал,
   оставляет документы прошлого чтения, а не читает диск. Sha commit-а — ключ кэша чтения: событие рабочего
   дерева без движения ref-а не перечитывает список; ref сдвинулся — перечитывается, и документы тоже.
3. **Fetch.** Main process делает `git fetch --prune origin <main>` только для Project-ов, которые показывает окно
   (подписчик `workflow.open`, `src/main/ipc/workflow.ts`): когда окно открывает Project, раз в 2 минуты, пока хоть одно
   окно его показывает, и при фокусе окна, не чаще раза в 30 с (`src/main/workflow/fetch.ts`). Project, за которым
   следят только Autopilot и уведомления (`waits-notify`), не fetch-ится: он читает то, что принёс последний fetch, свой
   или из терминала. Окружение — login shell, то же, что у `epic-status`, и ничего не спрашивает у пользователя:
   `GIT_TERMINAL_PROMPT=0`, `-c credential.interactive=false`, `GCM_INTERACTIVE=never`, ssh с `-o BatchMode=yes` (к
   команде, которую выбрал бы git: `GIT_SSH_COMMAND`, иначе `core.sshCommand`, иначе `ssh`); timeout 60 с, без
   `gc`/`maintenance`, без записи `FETCH_HEAD`. Fetch, которому нужен пароль, падает, и через 10 минут это видно.
   Ошибка fetch никогда не ломает чтение: список остаётся на последнем commit-е. Watch ref-ов следит за `refs/remotes/**` и
   `packed-refs`, так что fetch из терминала тоже вызывает перечитывание. В режиме `local-green` fetch не нужен и не
   идёт.
4. **Видно, откуда данные.** Модель несёт `source` (ref, sha, время последнего удачного fetch, причина). Когда main-ветка
   не разрешается (нет `origin`, пустой repository) — читается рабочее дерево, как раньше, и у списка Epic-ов строка
   «As of <short sha>» с причиной. Когда fetch не удаётся дольше 10 минут — та же строка с временем последнего
   обновления и ошибкой fetch. Пока всё свежо, строки нет.
5. **Ветки Ticket-ов.** Наложение статусов из локальных worktree `<epic>/<NN>` (`applyBranches`, ADR-0033) остаётся.
   Основная папка, когда она сама стоит на ветке Ticket-а (`parallel: single`), теперь тоже такой worktree: её claim
   накладывается на main, а не пропадает. Ticket-ы, взятые только на удалённой ветке или в PR без локального worktree,
   — вне этого решения.
6. **Поправка к ADR-0005** («worfy ничего не пишет в репозитории проектов»): `git fetch` пишет в `.git` Project-а
   objects и `refs/remotes/origin/<main>` — ровно то, что пишет любой fetch. Рабочее дерево, index, HEAD и локальные
   ветки он не трогает; contract test `test/contract/workflow-read-from-main.test.ts` это проверяет.

**Последствия.**

- **Silent mode** не меняется: Workflow folder не лежит ни в одной ветке (ADR-0042), рабочее дерево и есть правда.
  Корень Ticket-ов вне git — тоже рабочее дерево, без строки «As of».
- **Несколько repository** (ADR-0104): Project, чей корень — папка над repository и сам не repository, читается из
  рабочего дерева, как раньше. Ветки Ticket-ов в repository, которые называют его `Repo:` строки, читаются как прежде.
- Правка Ticket-а в рабочем дереве папки, не закоммиченная и не влитая в main, больше не видна в списке, пока не
  попадёт в main (или в ветку Ticket-а с worktree). Так и задумано: список показывает main.
- Fetch одновременно с `git fetch` пользователя может получить «cannot lock ref»; это ошибка одного fetch, следующий
  через 2 минуты.
- **Сеть.** Один fetch одной ветки раз в 2 минуты на каждый открытый в окне Project, плюс фокус окна: когда main не
  сдвинулся, это рукопожатие TLS или ssh и список одного ref-а, единицы KB; когда сдвинулся — новые objects этой ветки.
  Успешный fetch, после которого main на месте, не меняет модель и ничего не рассылает подписчикам: время последнего
  fetch-а попадает в модель только рядом с пометкой о сбое.
- **Linked machine.** Окно Linked machine, которое показывает Project этой машины, — тоже окно: fetch делает машина, где
  лежит Project, своим git и своими ключами; фокус окна на Linked machine fetch не запускает, работают 2-минутные.
  Свои Project-ы Linked machine читает и fetch-ит сама.
- Specs без статуса Ticket-ов сортируются по времени commit-а, который добавил spec в main; из рабочего дерева (Silent
  mode, нет `origin`) — по mtime, как раньше.
- **Test-ы.** Fetch — зависимость `WorkflowHub` (`fetch`), по умолчанию его нет; настоящий `gitFetch` передаёт только
  hub приложения (`src/main/ipc/workflow.ts`) и test-ы fetch-а, против bare repository на диске. Setup test-ов
  (`test/setup-no-remote-fetch.ts`) отказывает любому fetch-у к remote не на диске и валит test, который его запустил.

## Considered Options

- **Рабочее дерево + автоматический fast-forward папки.** Отброшен: папку держат чужие Session-ы (основной checkout
  занят Orchestrator-ом), неотслеживаемые файлы и detached HEAD мешают fast-forward, а запись в рабочее дерево нарушает
  ADR-0005 сильнее, чем fetch.
- **Скрытый собственный worktree на main.** Отброшен: второй checkout на Project — место на диске, `git worktree list`
  с лишней записью, его тоже нужно обновлять, а git objects дают то же без checkout-а.
- **`git show <ref>:<path>` на каждый файл.** Отброшен: сотни процессов на одно чтение Project-а с сотнями Ticket-ов;
  `git cat-file --batch` читает всё одним процессом.
- **Только `epic-status --ref`, остальное с диска.** Отброшен: spec Epic-а, которого ещё нет в папке, и текст Ticket-а
  расходились бы со списком — та смесь, которую запретил владелец.

## Amendments

- **2026-11-16, доработка после ревью #1898** (PR `fix/workflow-main-followup`, без Ticket-а). (1) `-o BatchMode=yes`
  добавляется только к команде, которая запускает сам ssh (имя программы `ssh` или `ssh.exe`, в любом регистре, с любым
  путём, после ведущих слов `NAME=value` и `env`); plink, TortoiseGitPlink и другие программы в `GIT_SSH_COMMAND` и `core.sshCommand` остаются как есть.
  (2) Guard fetch-а в test-ах получает URL, куда git действительно пойдёт, — после правил `url.<base>.insteadOf`
  (`git remote get-url origin`), а не сырой `remote.origin.url`. (3) Чтение документов, у которого git упал,
  повторяется само: через 2 с, затем вдвое дольше каждый раз, не реже раза в минуту, и сразу при движении main; первое
  чтение, которое упало, больше не роняет watcher — документы стоят пустыми с причиной (`readError` в `DocsState`) до первого
  удачного чтения, HANDOFF Node и секция ADR пишут «could not be read» с ошибкой git, а HANDOFF Node не прячется; watcher, созданный заново (hold, переход Full↔Silent), с таким чтением не стирает документы, которые уже
  показывает окно. (4) Workflow, по которому tools Canvas MCP Session-а (`link_card`) и Browser tools проверяют Epic и
  Ticket, читается так же, как список окна (`readWorkflow`: main-ветка, ветки Ticket-ов, исключение `local-green`), а не
  из рабочего дерева.
- **2026-11-29 — пункт 6: `land --verification` новой записи в `.git` Project-а не делает** (Epic
  `worfy-harness-guarantees`, Ticket 10, PR #2391; [ADR-0115](0115-harness-guarantees-in-hook-and-land.md)). Вид PR
  читает, о чём отметка `owner`, через `land --verification <N> -C <папка Project-а>`. Этот режим не делает `git fetch`
  — ни base branch, ни head PR, ни `refs/pull` — и ничего не пишет: он читает checkout таким, каким его оставил fetch
  этого пункта (review round 1 PR #2391 убрал первый вариант с fetch-ем). Head, которого в checkout нет, — ответ
  `unknown`: вид пишет «Verification paths: not known yet» без кнопки. Пункт 6 не расширяется.
- **2026-12-04 — пункт 2: файлы Evidence — из того же commit-а, что и их строки** (Epic `worfy-results`, Ticket 01;
  [ADR-0120](0120-results-and-library.md), пункт 5; решение владельца Q48). До этого строки Evidence Ticket-а читались из
  commit-а main-ветки, а сами скриншоты и клипы — с диска, из корня Ticket-ов (`evidenceImageStore`,
  `src/main/images/stores.ts`): у отставшей папки новая строка давала «File not found». Теперь адрес файла Evidence
  несёт commit, из которого прочитана строка, и байты берутся из git objects этого commit-а, отдельным процессом git.
  Где пункты 1, 4 и «Последствия» оставляют рабочее дерево — Silent mode, корень Ticket-ов вне git, main-ветка, которая не
  разрешается, `local-green` с папкой на main или на ветке Ticket-а, корень над несколькими repository, — файл
  по-прежнему с диска. Имена файлов store Evidence, предел 8 MB и перемотка клипа не меняются; код — Ticket 04 Epic-а.
- **2026-12-07 — пункт 6: режима `land --verification` больше нет** (решение владельца 2026-12-07, `worfy-polish` 231 и
  232): поправка 2026-11-29 о нём не действует. Подробно —
  [Amendment 2026-12-07 ADR-0115](0115-harness-guarantees-in-hook-and-land.md#amendments).
- **2026-12-27 — пункт 1: имя main-ветки берётся в одном месте, и Profile идёт первым** (`worfy-polish` 509). До этого
  `<main>` без `worktree.base` всегда было `main`, и в репозитории на `master` worfy не находил свою main-ветку, а в потоке с PR
  `origin/HEAD` перекрывал ветку, которую назвал Profile. Теперь имя даёт одна функция `mainBranch`
  (`src/main/workflow/main-ref.ts`). Её зовут чтение workflow, уведомление о несохранённых файлах, правки Epic-а, локальный merge
  в Run history и Work track. Порядок:
  - Profile назвал `worktree.base` — эта ветка. Имя remote снимается по списку remote-ов репозитория, поэтому `feature/main`
    не становится `main`. Если здесь такой ветки `origin` нет, в потоке с PR её заменяет `origin/HEAD`, а fetch просит и её:
    когда она придёт, worfy читает её. `origin/HEAD` в `worktree.base` — не имя ветки, а «не названа»;
  - Profile её не назвал, `pr-green-ci` — `origin/HEAD`, иначе `origin/main`, иначе `origin/master`;
  - Profile её не назвал, `local-green` — локальная `main`, иначе ветка, на которую указывает HEAD remote, иначе `master`.
  Project без `worktree.base` в репозитории с `main` читается ровно как раньше: поэтому среди локальных веток `main` стоит
  перед HEAD. worfy по-прежнему делает fetch только из `origin`, и workflow в потоке с PR читается только из него: при
  `worktree.base: upstream/main` и remote `upstream` это `origin/upstream/main`, если такая ветка есть, иначе `origin/HEAD`. Ветку
  другого remote читает только Work track; он и путь Ticket-а берут сначала ветку remote, а с `local-green` — локальную, как
  список Ticket-ов. `harness/lib/workflow-move.cjs` выбирает main-ветку в том же порядке.
