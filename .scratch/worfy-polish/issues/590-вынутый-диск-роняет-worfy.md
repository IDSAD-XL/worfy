# 590: Вынутый внешний диск с Project-ом роняет worfy на Mac

Type: task
Status: done 2026-12-29T23:10Z
PR: #3653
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/unplugged-disk.test.ts` exit 0 · mac - · 15cd9cde07ebbfd73ff5f6cd97a9a73609c5e7dd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/unplugged-disk.test.ts` exit 0 · mac - · a5d3a011a08290bf52130cb5407a220782883ba2
  - evidence: review pass · PR #3647 · - - · bbe427c483871cc1e183e2d76d6549887a3c249f
- [ ] Список мест из пункта 1 с ответами — в «Итог».
  - evidence: commit pass · worfy-polish/590: the feature pages, the result, and the macOS paths of CI · - - · dcb272833ed3d05106f1c965b43f3fc0fe4ccfdd
  - evidence: review pass · PR #3647 · - - · bbe427c483871cc1e183e2d76d6549887a3c249f
- [ ] Test-ы слежения (Ticket-ы, refs, документы, Cards) зелёные; для здорового Project-а число чтений то же.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/folder-watch.test.ts` exit 0 · mac - · dcb272833ed3d05106f1c965b43f3fc0fe4ccfdd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/folder-watch.test.ts` exit 0 · mac - · 15cd9cde07ebbfd73ff5f6cd97a9a73609c5e7dd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/folder-watch.test.ts` exit 0 · mac - · a5d3a011a08290bf52130cb5407a220782883ba2
  - evidence: review pass · PR #3647 · - - · bbe427c483871cc1e183e2d76d6549887a3c249f
- [ ] Страницы Feature на обоих языках верны.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · dcb272833ed3d05106f1c965b43f3fc0fe4ccfdd
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 15cd9cde07ebbfd73ff5f6cd97a9a73609c5e7dd
  - evidence: review pass · PR #3647 · - - · bbe427c483871cc1e183e2d76d6549887a3c249f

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
| `ipc/epic.ts`, открытый обзор Epic-а: его папка и материалы вне её | `link-safe-watch.ts` | держал файл, на который ведёт ссылка; теперь на Mac только папки |
| `link-safe-watch.ts`, цель ссылки на файл | `fs.watch` файла | да; на Mac его зовут только `folder-watch.ts` и `ipc/epic.ts`, оба через `foldersOnly`, и там следим за папкой этого файла |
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

Чтений столько же: одна таблица изменений прогнана на обоих способах, 21 для Ticket-ов и 12 для git, ответы совпали.

Раз в минуту и перед каждым чтением на Mac снимаются inode, размер, mtime и ctime всего, за чем следим: на том же Project-е
13–19 мс, 26–48 мс CPU, в фоне. Числа выше, кроме чтений, сняты до этой добавки: `lstat` на старте теперь есть и на Mac, по одному на файл.

### Решения

- **Минутный взгляд смотрит и на Workflow folder.** В Silent mode она может лежать на своём диске, а раньше её пропажу замечал
  только watch на файле.
- **Отдельно следим за папкой над корнем Ticket-ов и за папкой Project-а.** Когда удаляют папку целиком, macOS сообщает лишь о самой
  верхней. Побочная польза: перенос Project-а на Mac обычно виден сразу, а не через минуту.
- **Потерянное событие находит минутный взгляд** (review, замечание 1). У FSEvents один поток на процесс, libuv пересоздаёт его,
  когда включается или выключается любой watch папки, и событие этого мига теряется — также у файла, который заменили через
  rename. Взгляд сравнивает inode, размер, mtime и ctime Ticket-ов и refs с теми, что были перед последним чтением, и при
  разнице просит чтение. К диску он обращается не больше чем за двумя файлами сразу: у libuv четыре файловых потока на весь
  процесс, и медленный сетевой диск не должен занять все. Чаще минуты не смотрим. Замер на настоящем `WorkflowWatcher`, запись в миг, когда включаются 40 других watch-ей:
  событие не пришло за 300 мс у 60 Ticket-ов из 80 и у 48 веток из 80; после взгляда не прочитанных — 0 и 0.
- **Один способ на Mac для workflow и для обзора Epic-а** — `foldersOnly` в `folder-watch.ts` (замечание 2). Ссылки в обзоре ищутся
  заново после любой правки в папке Epic-а, как раньше: файл по ссылке, который пропадал или появился позже неё, снова под
  наблюдением. Для Ticket-ов ссылки ищутся, только когда пришла или ушла ссылка либо папка.
- **Пока нет диска с Workflow folder, причина не называется**, раздел Epics просто пуст: так сказано на странице (замечание 4).
- Windows и Linux не тронуты: там прежние chokidar и `link-safe-watch.ts`.

В qmd нашлись worfy-windows 37 и 76 (закрытие chokidar), worfy-harness 41 (корень, которого нет) и урок о `fseventsd`; новых
решений по слежению нет.

### Не проверено

- Настоящий внешний диск, сетевой диск, окно приложения и e2e. Диск в test-е — образ ExFAT; на APFS проверено только, что
  watch папки переживает отключение.
- Открытый обзор Epic-а минутного взгляда не имеет: потерянную в тот же миг правку он покажет со следующим изменением. Для его
  папки так было и раньше, для файла по ссылке это новое. Сам Ticket в списке взгляд находит.
- Удаление папки **над** Project-ом видно не сразу, а в пределах минуты.
