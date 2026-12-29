# 590: Вынутый внешний диск с Project-ом роняет worfy на Mac

Type: task
Status: open
Blocked by: —

Source: review PR-а #3638 (Ticket 580)

Кто: агент. Глубина review — `high` (слежение за файлами всех Project-ов).

## Что получает человек

Project лежит на внешнем диске, диск выдернули. Сегодня worfy на Mac аварийно завершается вместе со всеми открытыми Session-ами. После правки worfy работает дальше, в пределах минуты говорит «Project folder not found: <путь>», а когда диск вернулся, продолжает сама.

## Что известно

- Падение — `abort` в libuv: `uv__fs_event < uv__io_poll`. Его даёт `fs.watch` на **один файл** (kqueue), когда том исчезает. `fs.watch` на папку (FSEvents) процесс не роняет.
- Файлы по одному держит chokidar: `src/main/workflow/watch.ts` (Ticket-ы, refs git-а, документы), `src/main/cards/store.ts`, `src/main/claude-home/registry.ts`.
- Повтор: disk image (`hdiutil create`, `attach`), Project внутри, `hdiutil detach -force`; exit 134 на ExFAT и на APFS. Обычный eject система отклоняет, пока файлы открыты.
- С рекурсивным watch папки (`ticketsWatch: 'links-read-first'`) тот же сценарий прошёл целиком.

## Что делаем

1. Найти все места, где worfy следит за файлами **внутри папки Project-а** или в другом месте, которое выбирает человек (Workflow folder, репозитории Project-а, worktree-ы): `grep` по `chokidar`, `fs.watch`, `watchFile`. Список с ответом «может ли держать watch на файле» — в «Итог».
2. На Mac ни одно из них не держит `fs.watch` на отдельном файле: следим за папкой. Что приходит от папки, отбираем сами. Число открытых handle-ов и чтений здорового Project-а не растёт.
3. Папки самой worfy и `~/.claude` лежат на системном диске: там достаточно назвать риск, если правка не бесплатна.
4. Windows и Linux ведут себя как раньше.
5. Страницы `docs/features/projects.md` и `workflow.md` (en и ru) говорят, что бывает с вынутым диском.

## Готово, когда

- [ ] Test на disk image (только Mac, иначе пропуск с причиной): настоящий hub в отдельном процессе, `hdiutil detach -force` → процесс жив, причина названа, после `attach` правка Ticket-а видна. До правки test красный (exit 134).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/unplugged-disk.test.ts` exit 0 · mac - · dcb272833ed3d05106f1c965b43f3fc0fe4ccfdd
- [ ] Список мест из пункта 1 с ответами — в «Итог».
  - evidence: commit pass · worfy-polish/590: the feature pages, the result, and the macOS paths of CI · - - · dcb272833ed3d05106f1c965b43f3fc0fe4ccfdd
- [ ] Test-ы слежения (Ticket-ы, refs, документы, Cards) зелёные; для здорового Project-а число чтений то же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/folder-watch.test.ts` exit 0 · mac - · dcb272833ed3d05106f1c965b43f3fc0fe4ccfdd
- [ ] Страницы Feature на обоих языках верны.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · dcb272833ed3d05106f1c965b43f3fc0fe4ccfdd

## Итог

Внешний диск с Project-ом выдернули — worfy и остальные Session-ы работают дальше. В пределах минуты раздел Epics говорит
«Project folder not found: <путь>»; диск вернулся — Project читается и слежение продолжается само.

На Mac worfy следит за Project-ом только через папки: новый модуль `src/main/workflow/folder-watch.ts`. Он говорит событиями
chokidar, поэтому правила `WorkflowWatcher` для пропавшего и подменённого корня остались прежними.

### Кто за чем следит

| Место | Чем следит | Может ли держать watch на файле |
|---|---|---|
| `workflow/watch.ts`, корень Ticket-ов (Project или Workflow folder) | было chokidar | держал каждый файл; теперь на Mac только папки |
| `workflow/watch.ts`, refs, `packed-refs`, HEAD worktree-ов (repository Project-а) | было chokidar | держал каждый файл; теперь на Mac только папки |
| `link-safe-watch.ts`, цель ссылки на файл | `fs.watch` файла | да; на Mac его зовёт только `folder-watch.ts`, и там следим за папкой этого файла |
| `docs/watch.ts`, HANDOFF, ADR, темы Product Session | `fs.watch` папок | нет |
| `workflow/watch.ts`, файл Profile-а и папка Project-а | `stat` по таймеру | нет |
| `cards/store.ts`, Cards в папке данных worfy | chokidar | **да** — не менялось |
| `claude-home/registry.ts`, `~/.claude` и папки аккаунтов | chokidar | **да** — не менялось |
| `usage/transcript-index/watch.ts`, `projects/` в папке Claude | `fs.watch` папки | нет |
| `agent/limits.ts`, папка данных worfy | `fs.watch` папки | нет |
| `gate/state-watch.ts`, папка gate в Harness | `fs.watch` папки | нет |

`watchFile` в `src` не вызывается нигде.

**Риск, который остался.** Cards и `~/.claude` лежат на системном диске, его не вынимают. Если папку данных (`WORFY_DATA_DIR`) или
папку Claude (`CLAUDE_CONFIG_DIR`) перенесли на внешний диск, вынутый диск по-прежнему завершит worfy.

### Чего это стоит здоровому Project-у

Замер на 60 Epic-ах, 720 Ticket-ах и 100 ветках, chokidar → папки:

- открытых watch — 1006 → 5; от числа Ticket-ов и веток их число больше не зависит;
- CPU на старте — 228 → 47 мс; `lstat` на старте — 1002 → 1, `readdir` — 123 → 121;
- после правки одного Ticket-а обращений к диску меньше, чем было.

Чтений столько же: одна таблица изменений прогнана на обоих способах, 19 для Ticket-ов и 12 для git, ответы совпали.

### Решения

- **Минутный взгляд смотрит и на Workflow folder.** В Silent mode она может лежать на своём диске, а раньше её пропажу замечал
  только watch на файле.
- **Отдельно следим за папкой над корнем Ticket-ов и за папкой Project-а.** Когда удаляют папку целиком, macOS сообщает лишь о самой
  верхней. Побочная польза: перенос Project-а на Mac обычно виден сразу, а не через минуту.
- Windows и Linux не тронуты: там прежние chokidar и `link-safe-watch.ts`.

В qmd нашлись worfy-windows 37 и 76 (закрытие chokidar), worfy-harness 41 (корень, которого нет) и урок о `fseventsd`; новых
решений по слежению нет.

### Не проверено

- Настоящий внешний диск, сетевой диск, окно приложения и e2e. Диск в test-е — образ ExFAT; на APFS проверено только, что
  watch папки переживает отключение.
- У FSEvents один поток на процесс, и он пересоздаётся, когда включается любой watch папки. Правка Ticket-а, попавшая в этот миг,
  видна только со следующим изменением. Для новых и заменённых файлов так было и раньше, для правки файла на месте это новое.
- Удаление папки **над** Project-ом видно не сразу, а в пределах минуты.
