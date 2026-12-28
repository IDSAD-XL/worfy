# 569: Замок Ticket-а не попадает в git, и все записи идут под ним

Type: task
Status: done 2026-12-28T19:36Z
PR: #3632
Blocked by: 538
Source: review worfy-polish/538 (PR #3578), находки уровня low двух reviewer-ов, 2026-12-28

Кто: агент. Глубина review — `medium`.

## Что делаем

1. После Ctrl+C замок остаётся в папке Ticket-ов, и `git add .scratch` берёт `.lock/owner` в commit (`harness/bin/ticket:624`). Замок лежит вне папки Ticket-ов.
2. Правка Ticket-а из worfy (`src/main/ipc/epic-edit.ts:14`) и запись ответа владельца (`owner-check/record.cjs`) берут тот же замок.
3. `harness/hooks/gate.mjs:1128` не советует `GATE_SCOPE=all`, когда он уже задан. `harness/hooks/stop.mjs:304` даёт на Windows команду для PowerShell.
4. `harness/bin/TICKETS.md:77-79` называет предел 60 s так, как он есть.
5. Зелёный `fast` не снимает красный `full` того же head-а. `after-compact` при `parallel: single` называет верный Ticket.

## Готово, когда

- [ ] Пункты 1–3 и 5: test на каждый, красный без исправления, в том числе замок по symlink и «`ticket evidence` без записи замок не берёт».
  - evidence: test-run pass · bash harness/bin/tests/{ticket-lock,owner-check}.test.sh, harness/hooks/tests/{stop-gate-cycle,session-hooks}.test.sh, test/contract/epic-edit.test.ts exit 0; each rule red without its line · mac - · 708d019f64ca3be8b6ea60ca70e855331f3d4acb
  - evidence: test-run pass · after the review: harness/bin/tests/{ticket-lock,owner-check}.test.sh, harness/hooks/tests/{stop-gate-cycle,session-hooks}.test.sh, test/contract/epic-edit.test.ts exit 0 · mac - · b00380bad7b85c7b73ba97f8e0c57932d285c1ca
  - evidence: review pass · PR #3621 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] `docs/features/harness.md` и русская страница верны. CI PR-а зелёный.
  - evidence: test-run pass · docs.test.ts, feature-pages-in-build.test.ts exit 0; the CI of the PR is not in this line · mac - · 708d019f64ca3be8b6ea60ca70e855331f3d4acb
  - evidence: test-run pass · after the review: docs.test.ts, feature-pages-in-build.test.ts exit 0; the CI of the PR is not in this line · mac - · b00380bad7b85c7b73ba97f8e0c57932d285c1ca

## Где в коде

- `harness/bin/ticket`, `harness/lib/ticket-lock.cjs`, `harness/skills/owner-check/record.cjs`, `harness/hooks/gate.mjs`, `gate-paths.mjs`, `stop.mjs`, `after-compact.mjs`; `src/main/ipc/epic-edit.ts`, `src/main/workflow/ticket-lock.ts`

## Итог

1. **Lock вне папки Ticket-ов.** Он лежит в Harness home, `ticket-locks/<hash настоящего пути>.lock` (`harness/lib/ticket-lock.cjs`). Папка `.git` не подошла:
   Workflow folder в Silent mode может не быть репозиторием. Команда, прерванная Ctrl+C, оставляет lock там, где git его не видит; следующая запись
   забирает его сразу. У symlink-а и самого Ticket-а lock один.
   - Прежняя копия Harness ставит lock рядом с Ticket-ом. Новая ждёт и его, а оставленный мёртвым процессом убирает. Обратного нет: прежняя копия
     нового места не видит, и запись двух копий сразу защищена, только если первой начала прежняя.
   - Harness home закрыт для записи (sandbox агента): lock берётся рядом с Ticket-ом, как раньше, иначе `ticket` там перестал бы работать.
2. **Все записи под ним.** Правка и Undo Ticket-а в окне worfy (Silent mode; в Full mode worfy файл Ticket-а не пишет) и отметка `[x]` в `record.cjs`.
   worfy загружает тот же script из своей копии Harness, ждёт до 10 секунд, не останавливая окна, затем отказывает. Найдено сверх списка: `ticket migrate` писал
   без lock-а; теперь файл, изменившийся после чтения, он не трогает и заканчивается с exit code 1. Агент, который правит файл руками, lock не берёт.
3. **Советы gate.** Run, который уже взял все пакеты, `GATE_SCOPE=all` не советует, а говорит, что script-ов этого профиля нет. Stop hook на Windows
   даёт две команды, для PowerShell и для Git Bash: у агента там бывает любой из двух.
4. **Предел 60 s.** `TICKETS.md` говорит: lock мёртвого процесса забирают сразу, а старше 60 секунд — любой, даже если его владелец жив.
5. **Red от `full`.** Marker называет профиль и commit. Зелёный `fast` на том же commit-е red не снимает и говорит об этом; снимает зелёный `full` или
   любой зелёный run на другом commit-е. Red `fast` поверх него его не заменяет. Правка без commit-а head не меняет, поэтому после неё нужен `full` или commit.
   Сомнение из Ticket-а 538 решено так: повтор одних упавших шагов red не снимает, но Stop hook держит ход не больше двух раз.
6. **`after-compact` при `parallel: single`.** На ветке Ticket-а текст начинается с этого Ticket-а и его файла. Hook не знает, кто перед ним, поэтому строка
   обращена к тому, кто Ticket делает. Epic сводки теперь находится и по строке `Branch:` Ticket-а, а не только по форме ветки.

Из qmd: Ticket 538 (там же оба подозрения пункта 5) и страница `gate-and-github.md`, где прежнее поведение `fast` было записано как есть.

После review (пять находок low):
- Команда, которой нельзя писать в Harness home, читает lock другого процесса там и ждёт его; раньше она его не видела, и строка Evidence терялась.
- Stop hook для red от `full` говорит, что запускать его надо по правилам Project-а, а не голой командой.
- `after-compact`: из нескольких Ticket-ов на одной ветке назван claimed, затем тот, что не done.
- `ticket migrate`: файл, lock которого не взять, назван, остальные записаны; комментарий и `TICKETS.md` говорят так же.
- Test на то, что отданный lock не оставляет listener-а `exit`.
- Поправки 2026-12-28 в ADR-0123 (кто держит lock, где он лежит и почему) и ADR-0005 (папка lock-а в Harness home).

Не проверено: Windows и настоящий PowerShell (test сверяет текст команды), Linux с git, где новая ветка — `master`, e2e, CI.
