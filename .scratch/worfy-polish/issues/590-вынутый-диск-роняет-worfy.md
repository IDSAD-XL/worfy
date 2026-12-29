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
- [ ] Список мест из пункта 1 с ответами — в «Итог».
- [ ] Test-ы слежения (Ticket-ы, refs, документы, Cards) зелёные; для здорового Project-а число чтений то же.
- [ ] Страницы Feature на обоих языках верны.
