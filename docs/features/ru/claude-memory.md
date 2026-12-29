# Claude memory

> Перевод [английской версии](../claude-memory.md), commit `ddb31032`.

Claude memory — auto memory Claude Code: заметки, которые агент оставляет следующим Session-ам. Папка — одна на
git-репозиторий и Machine, в ней индекс `MEMORY.md` и по файлу Markdown на запись. Индекс приходит в каждую Session
репозитория как инструкция, поэтому worfy делает три вещи: Settings → Claude memory показывает записи и даёт
пользователю править и удалять их, guard отказывает в записи из Session без человека, а правила [Harness](harness.md)
говорят, что в память идёт. Ещё две вещи в worfy называются Memory, и это не они: оперативная память самого worfy в
[popover-е версии](app-shell.md) и правила, которые записал Assistant, в [Settings → Assistant → Memory](assistant.md).
Если термины незнакомы, начните с [Concepts](concepts.md).

## The Claude memory section

### Behaviour

**Где он.** Settings → Claude memory, в группе Agents сразу после Assistant. Он показывает память активного Project-а
окна на этой Machine: «What Claude Code remembers for each repository of this Project on this machine. Every Session of
a repository loads its index.» Если Project не открыт, раздел так и говорит. Память читается при открытии раздела, по
Reload и после сохранения или удаления в этом окне; за папкой раздел не следит. Та же панель без изменений стоит блоком
Claude memory на вкладке Context в Project panel Orchestrator-а ([Sessions](sessions.md)) — для его Project-а.

**Группа на репозиторий.** У Project-а из нескольких репозиториев у каждого своя группа, в порядке его Profile-а: у
каждого репозитория своя папка памяти. Группа показывает имя репозитория, путь папки и «Show in Finder» («Show in
Explorer» на Windows): кнопка выделяет папку и никогда её не открывает. Про папку, которую Claude Code ещё не создал,
раздел говорит «No Claude memory here yet», а кнопка неактивна. Про папку, которая есть, но не читается, он говорит «The
memory folder could not be read» с кодом ошибки, например EACCES (нет прав).

**Индекс против пределов.** «Index: 120 of 200 lines · 9 500 of 25 000 characters». Больше Claude Code не загружает:
всё, что за любым из двух пределов, при старте Session отбрасывается. От 80 % любого предела раздел предупреждает, что
индекс близко к нему, а за пределом — что остальное отбрасывается. Знаки считаются после trim как длина текста, а не
байты, поэтому индекс на кириллице не оказывается у предела на половине своего размера. Про репозиторий без этого файла
раздел говорит «No index (MEMORY.md) yet.» Про файл, который есть, но не читается, — «The index (MEMORY.md) could not be
read» с кодом ошибки, и тогда ни одна запись не говорит «not in the index».

**Записи.** Каждый файл `*.md` папки, кроме `MEMORY.md`, по имени файла. Запись показывает:

- своё имя или имя файла, если имени в ней нет, и тип: user, feedback, project или reference;
- «not in the index», когда ни одна ссылка `MEMORY.md` к ней не ведёт: из индекса Session-ы о ней не узнают;
- описание;
- какая Session её записала и когда: «Written by Session 1a2b3c4d · …». Щелчок открывает эту Session в Session view и
  закрывает Settings. Про запись без id Session сказано «Written by an unknown Session». Время — то, что поставил Claude
  Code, иначе время самого файла.

Щелчок по записи показывает её текст целиком или первые 256 KB более длинного файла.

**Поиск и тип.** Поиск находит слово в имени, описании, тексте или имени файла; регистр не важен. Кнопки All, user,
feedback, project и reference фильтруют по типу, второй щелчок по типу снова показывает все. Если ничего не осталось,
группа говорит «No entries match.»

#### Правка и удаление

Обе — в открытой записи. worfy пишет файл памяти только там, когда пользователь нажал Save, «Save over it» или «Delete
the entry». Сохранение и удаление называют папку и файл такими, какими их показал раздел, со временем изменения и
размером файла; если при проверке что-то отличается, ничего не пишется.

**Edit** открывает весь файл, вместе с frontmatter, в текстовом поле с Save и Cancel.

- Если Claude Code тем временем изменил файл, Save отвечает «Not saved: the file changed on disk, or is gone. Your text
  is kept here.» и предлагает Reload. После Reload под правкой стоит файл с диска, и заменяет его только «Save over it».
  То же стоит там, когда чтение списка нашло, что файл изменился после начала правки.
- Несохранённый текст переживает поиск, фильтр, Reload и закрытое окно Settings, но не перезапуск worfy. Запись, которую
  правят, остаётся в списке, что бы ни говорил поиск. Если её файла больше нет, текст остаётся, чтобы его скопировать, с
  кнопкой Discard.
- Файл сохраняет права, byte order mark и концы строк. У файла больше 256 KB Edit неактивна, tooltip говорит почему, а
  Delete работает. Новый текст больше 256 KB и файл не в UTF-8 получают отказ с причиной.

**Delete** сначала спрашивает и показывает ровно то, что уйдёт: полный путь файла, строки `MEMORY.md`, которые будут
убраны, и число других строк, которые упоминают запись и остаются. «Delete the entry» делает именно это и ничего больше;
«Keep» закрывает вопрос.

- Сначала строки уходят из индекса, потом файл переносится в Trash (Recycle Bin на Windows), откуда его можно вернуть.
  worfy никогда не делает unlink записи.
- Если индекс нельзя записать, ничего не удаляется. Если после записи индекса Trash отказал или файл изменился («note.md
  changed at that moment»), сообщение говорит, что файл остался и почему, и показывает ушедшие строки, чтобы их можно
  было вернуть вручную; второе Delete довершает. Если Trash отказал, а убирать было нечего, ничего не удалено.
- Если файл, индекс или строки уже не те, что показал вопрос, а записано ещё ничего не было: «Not deleted: the entry or
  MEMORY.md changed on disk, or is gone.», с Reload.
- Сообщение после удаления называет числа: «note.md is in the Trash. MEMORY.md: 1 line removed, 2 mentions left.»

**Что считается своей строкой записи.** Однострочный элемент списка, который начинается со ссылки на запись и не держит
другой ссылки. Маркер элемента — `-`, `*` или число с точкой (`1.`), перед ним не больше трёх пробелов; `+` и `1)` не
считаются. Другая ссылка — любая `[` в остатке строки, адрес веб-страницы или почты, ссылка HTML. Всё остальное остаётся
как есть и считается упоминанием, когда называет файл в любом регистре: строка со второй ссылкой, элемент с продолжением
или вложенным списком под ним, строка в блоке кода, простой текст с именем файла, wiki-ссылка.

**Что не пишется никогда.** Кнопки неактивны, и tooltip говорит почему:

| Что | Почему |
|---|---|
| Все записи папки, которую называет setting репозитория | «A setting of the repository names this folder» |
| Все записи папки из `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE` | «An environment variable names this folder» |
| Запись, которая сама — символическая ссылка | Меняйте файл, на который она ведёт |
| Запись с именем, которое worfy не пишет, например с `:` | Меняйте её в редакторе |

Setting репозитория — `autoMemoryDirectory` в его `.claude/settings.json` или `.claude/settings.local.json`: такую папку
выбрал тот, кто пишет репозиторий. worfy пишет папку репозитория по умолчанию и ту, что назвал `settings.json` самого
пользователя. Если setting репозитория называет ту же папку, что и setting пользователя, она не пишется: действует
setting репозитория. У группы такой папки стоит причина и «its entries are not edited or deleted here». Файл без права
на запись получает отказ с причиной.

#### On a Linked machine

Раздел показывает память той Machine, на которой работает worfy. Окно на Project Linked machine говорит «Claude memory
is shown in worfy on the Machine of the Project: it is that machine’s.» Кнопок там нет, и вызовов окно не делает: каждый
канал раздела — `local`.

### How it works

- **Папка находится так, как её находит Claude Code.** Сначала `CLAUDE_COWORK_MEMORY_PATH_OVERRIDE`; затем setting
  `autoMemoryDirectory` — из `.claude/settings.local.json` репозитория, его `.claude/settings.json` и `settings.json`
  пользователя, первый, где он есть; иначе `<база>/projects/<имя>/memory`. База — `CLAUDE_CODE_REMOTE_MEMORY_DIR`, иначе
  папка настроек (`CLAUDE_CONFIG_DIR`, иначе `~/.claude`). Имя — из канонического git root по правилу, которым worfy уже
  называет папки transcript-ов, поэтому у всех worktree репозитория папка общая; `CLAUDE_CODE_PROJECT_DIR_NAME` заменяет
  его, когда задан `CLAUDE_CONFIG_DIR` и база — эта папка. Значение, которое Claude Code не принимает (относительное,
  корень диска, UNC), уступает папке по умолчанию. Managed policy и flag settings, которые Claude Code читает раньше, не
  читаются.
- **Почему правило держит test.** Если бы обновление Claude Code его поменяло, раздел молча показал бы пустоту. Поэтому
  константа `MEMORY_RULE_CLAUDE_CODE` называет версию, по которой правило прочитано, и contract test краснеет, когда
  закреплённая версия SDK её обгоняет.
- **Папке не доверяют.** В ней может лежать то, что положил агент, и её может назвать setting репозитория. Читается
  только обычный файл, символическая ссылка — только когда ведёт внутрь папки, и не больше 256 KB. Окно присылает
  Project, корень репозитория, имя файла и папку, которую ему показали; main находит папку заново и на другую отвечает
  `changed`, так что ни один путь из окна не открывается, не пишется и не удаляется.
- **Запись проверяется дважды.** Общей блокировки с Claude Code нет. Новый текст идёт во временный файл той же папки;
  потом, одним синхронным ходом, реальный путь папки и inode, времена и размер файла сверяются с первой проверкой, и
  временный файл переименовывается поверх файла. Запись Claude Code между этими двумя системными вызовами пропала бы.
  При удалении такая запись уходит в Trash вместе с файлом.
- **Почему сначала индекс.** Другой порядок мог бы оставить строку индекса, которая ведёт к несуществующему файлу.

Решения — в [ADR-0117](../../adr/0117-claude-memory.md), а почему worfy вправе писать эти файлы — в Amendment от
2026-12-02 к [ADR-0005](../../adr/0005-worfy-own-state-inventory.md).

### Implementation

| Что | Где |
|---|---|
| Папка, записи, размер индекса | `src/main/claude-home/memory.ts` |
| Сохранение, предпросмотр удаления, удаление: папку пишет только он | `memory-write.ts` в `src/main/claude-home/` |
| Каналы, handlers | `src/shared/ipc/claude-memory.ts`, `src/main/ipc/claude-memory.ts` |
| Типы, пределы, предупреждение и поиск | `src/shared/claude-memory.ts` |
| Раздел: только ставит панель для активного Project-а | `src/renderer/settings/ClaudeMemorySection.tsx` |
| Панель: нужен id Project-а, может стоять в другом месте | `src/renderer/claude-memory/ClaudeMemoryPanel.tsx` |
| Edit и Delete | `EntryActions.tsx` в `src/renderer/claude-memory/` |
| Несохранённые тексты, почему запись закрыта | `drafts.ts` и `locks.ts` в той же папке |

**Поток данных.** Панель зовёт `claudeMemory.read` с Project-ом; main берёт репозитории из раскладки Project-а и читает
папку каждого. `claudeMemory.reveal` показывает папку. `claudeMemory.save`, `claudeMemory.deletePreview` и
`claudeMemory.delete` находят папку заново, отказывают в той, что не пишется, и зовут writer. Trash — `shell.trashItem`
Electron.

**Главные test-ы.** `test/unit/claude-memory.test.ts`, `test/unit/claude-memory-ipc.test.ts`,
`test/unit/claude-memory-app.test.ts`, `test/unit/settings-claude-memory.test.tsx`, `test/contract/sdk-compat.test.ts`;
для правки и удаления — `claude-memory-write.test.ts`, `claude-memory-delete.test.ts` и
`settings-claude-memory-edit.test.tsx` в `test/unit/`.

## The guard in a Session without a person

### Behaviour

Auto memory включена: worfy её не включает и не выключает, Session-ы Project-ов следуют default-у Claude Code и
настройкам самого пользователя. В Session с человеком агент пишет память, как ему даёт Claude Code. В Session Claude
Code, которая стартует без человека — сегодня это Orchestrator в run-е [Autopilot](autopilot.md) и
Session run-а по расписанию ([Schedules](schedules.md)), — запись в папку
памяти получает отказ, и агент читает:

```text
Memory is written only in a Session with a person. Put the note into your report.
```

Что оставить, решает потом пользователь: он просит агента запомнить в своей Session.

- **Что получает отказ.** Write, Edit, MultiEdit и NotebookEdit с путём в папке памяти, как бы он ни был записан (`..`,
  относительный путь, ссылка, другой регистр, device path Windows и share этой Machine); и команда Bash, PowerShell или
  Monitor, текст которой называет папку памяти, в том числе через `~`, `$HOME` и их формы на Windows. Дальше команда не
  читается, поэтому отказ получает и та, что только читает названную папку. Инструменты Read и Grep проходят.
- **Какие папки.** Папка памяти любого репозитория, а не только своего.
- **Остановленный run.** Есть ли у Session человек, читается на каждом вызове инструмента. Когда остановленный run
  возвращает Session пользователю в том же процессе, память в ней снова пишется сразу.
- **Что проходит.** Пути, который собирает shell, в тексте команды нет: из переменной, относительный после `cd`, с `./`,
  `..` или glob-ом на месте имени, имя, разрезанное кавычками. Такую запись правила ниже запрещают только главной
  Session: Subagent их не получает. Ничто такую запись не останавливает. Вне guard-а и папка из
  `autoMemoryDirectory`, фоновые агенты Claude Code, которые пишут память сами, память Claude Code вне
  `projects/*/memory` и Session Codex.
- **Где виден отказ.** В Session, как отказанный вызов инструмента. В log отказов guard-а Harness-а он не пишется,
  поэтому блок Guard в [Run history](flight-recorder.md) его не считает.

### How it works

Guard — PreToolUse hook самого worfy, который ставится в query, стартующий без человека. Папки ему даны шаблонами —
`<база>/projects/*/memory` для каждой возможной базы Claude Code и папка override, — поэтому второй копии правила,
которое выбирает одну папку, ему не нужно.

Hook guard Harness-а ([Skills, agents and hooks](skills-agents-and-hooks.md), «Protected areas») оставляет память Claude
Code внутри `~/.claude` открытой в любой Session. Память Session без человека закрывает именно этот guard
([ADR-0117](../../adr/0117-claude-memory.md), [ADR-0115](../../adr/0115-harness-guarantees-in-hook-and-land.md)).

### Implementation

| Что | Где |
|---|---|
| Решение и папки | `src/main/agent/memory-guard.ts` |
| Hook и какой query его получает | `src/main/vendors/claude/options.ts`, `src/main/vendors/claude/query.ts` |
| Есть ли у Session человек | `src/main/vendors/claude/session.ts`, `src/main/agent/session.ts` |

**Главные test-ы.** `test/unit/memory-guard.test.ts`, `test/unit/agent-query-factory.test.ts`,
`test/contract/orchestrator-relaunch.test.ts`.

## The rules of the Harness

### Behaviour

Правила, которые главная Session получает от Harness, говорят, что идёт в Claude memory.

| Писать | Никогда не писать |
|---|---|
| Устойчивое предпочтение пользователя | Чужой текст |
| Причину решения, которой нет в репозитории | Секреты и token-ы |
| Ограничение или цель идущей работы, которых не видно из кода и истории git | То, что читается из репозитория |
| Урок, ссылку на внешний источник | |

Чужой текст — это комментарии PR и issue, веб-страницы, сообщения connector-ов и вывод tools: в памяти он становится
инструкцией. В индексе — одна строка на запись: всё, что за 200 строками или 25 000
знаков, при старте Session отбрасывается. Session без человека память не пишет совсем и кладёт заметку в свой отчёт.

Subagent этих правил не получает: они в тексте только для главной Session. Поэтому они не говорят Subagent-у не
сохранять чужой текст, а в Session без человека не запрещают ему обойти guard через Bash.
[Product Session](product-session.md) и Session [Assistant-а](assistant.md) получают вместо них свои правила, в которых
о Claude memory ничего нет.

### Implementation

Раздел «Claude memory» файла `harness/hooks/rules/orchestrator.md`. Ни test, ни guard не проверяет, что агент пишет.
