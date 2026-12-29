# 585: `bin/verify`, приёмка и git Schedule-ов: мелочи

Type: task
Status: done 2026-12-29T23:10Z
PR: #3653
Blocked by: None — can start immediately
Source: остатки review batch-ей 62 и 63, 2026-12-28 (номера строк — по голове batch-а 63, перечитать перед правкой)

Кто: агент. Глубина review — `medium`.

## Что случилось

- `harness/bin/verify` отвечает `green` после зелёного `fast` поверх красного `full` на том же commit-е, а приложение и Stop hook показывают красное (ticket 569).
- `harness/skills/owner-check/record.cjs`: если список пунктов изменился между чтением и lock-ом, галочка может лечь на другой пункт.
- `src/main/schedules/run.ts`: пометка «server открыл собственный login человека» одна на все remotes одного запуска. При двух remotes, открытых разным аккаунтам, причина отказа неверна (ticket 578).
- `src/main/autopilot/run.ts`: `closeMarks` идёт раньше `continuedStatuses`; два файла Ticket-а с одним номером читаются по-разному в `closedIn` и `closedLines` (ticket 567).
- `src/main/agent/attachments.ts`: проверку «is not a copy worfy made» не держит ни один test (ticket 568).
- Очередь тяжёлых проверок (ticket 550): готовая строка для `pnpm lint 2>&1 | tail -1` тут же отклоняется правилом о pipe; gate full одного PR через `e2e-lock.cjs` не просит долгого ожидания (`GATE_LONG_WAIT`); значение переменной с необычным знаком в имени (`A-B=…`, `A:=…`) попадает в имя проверки; guard не видит `yarn workspaces run lint`, `corepack pnpm@9 lint`, `vitest run --pool forks`; нет test-а на hook вместе с `GATE_LONG_WAIT=1`.

## Что получает человек

Один ответ «зелёное или красное» везде; отметка владельца стоит на своём пункте.

## Что делаем

1. `verify` читает тот же след красного `full`, что и gate, и отвечает `red` с причиной.
2. Под lock-ом пункт ищется по тексту, а не по номеру; не нашёлся — отказ.
3. Пометка о login-е хранится по имени remote.
4. Порядок и поиск в `run.ts` приведены к одному правилу.
5. Строка в `attachments.ts` убрана или получает test.
6. Готовая строка guard-а проходит и остальные его правила; остальное из списка об очереди исправлено.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления; Harness — и shell test.
  - evidence: test-run pass · verify, owner-check, ticket-evidence, wave-gate .test.sh; gate-verify-agreement, harness-heavy-queue, git-under-project-account, attachments, autopilot-run .test.ts: exit 0; 8 mutants red · mac - · 607aa6134ad98e03daf31f5d1db2f06bdee4022a
  - evidence: test-run pass · after the review: owner-check, ticket-evidence and 29 more .test.sh; harness-heavy-queue.test.ts and the vitest files that name the changed files: exit 0; 4 more mutants red · mac - · 71f23a89f6d4287bb7dddedc32f3c445b3c6a8ee
  - evidence: test-run pass · after the second review: owner-check and 30 more .test.sh; harness-heavy-queue.test.ts and the 166 vitest files that name the changed files: exit 0; 9 more mutants red · mac - · d99b4d0e3a097e6eac578e28e374cccbfb4811e9
  - evidence: review pass · PR #3644 · - - · bbe427c483871cc1e183e2d76d6549887a3c249f
- [ ] CI PR-а зелёный.

## Итог

1. **`bin/verify`.** Пока red marker оставлен `full` на этом commit-е, ответ про нынешнее дерево — `red` (exit code 2), какой бы run ни был последним:
   `green`, `none` или `unverified`. `reason` называет `full` и говорит, что снимает red: зелёный `full` или зелёный run на другом commit-е. Правило то же,
   что у gate, Stop hook и приложения (`isRedFull`), второй записи его нет.
2. **Отметка владельца.** Хуже, чем сказано в Ticket-е: на чужой пункт могла лечь не только галочка, но и сама строка Evidence, потому что `ticket evidence`
   искал пункт по номеру. Новый параметр `ticket evidence --hash` находит пункт по hash-у текста под lock-ом; `record.cjs` передаёт его и так же ищет пункт
   для галочки. Текста нет — отказ, ничего не записано. Из нескольких пунктов с одним текстом берётся тот, чей номер назван, но только пока
   число пунктов прежнее (`--items`); иначе отказ. Rework ticket называет нынешний номер пункта, а Pass на rework находит исходный пункт по тексту.
3. **Login по имени server-а — уже было сделано** в batch-е 62: `logins` в `startOf` хранит пометку на каждый server, test «the login that opened one remote
   says nothing of another» в `test/contract/git-under-project-account.test.ts`. Код не менялся; mutant с одной пометкой на всех делает этот test красным.
4. **Autopilot.** Простая перестановка (`closeMarks` после `continuedStatuses`) не помогала: первое чтение статусов само убирало пометку, и строка `done` о ней
   не писалась. Теперь это чтение пометок не трогает, а `closeMarks` идёт после записи изменившихся строк, поэтому `done` пишется один раз. Из двух файлов
   с одним номером Ticket закрывает тот, что done, и в журнал идёт его строка: так же журнал читает `checkpoint.ts`.
5. **`attachments.ts`.** Проверка убрана. Копия файл или нет, решает папка, где он лежит, а не слово в сообщении. Файл внутри Project-а, названный копией,
   принимается как файл Project-а; вне Project-а и вне папки копий — отказ, как раньше.
6. **Очередь тяжёлых проверок.**
   - Готовая строка guard-а получает `set -o pipefail; `, когда pipe потерял бы exit code, но только в строке, где это заведомо не меняет ничего другого:
     вывод проверки идёт в `tail`, `cat`, `tee` или `sort`, от pipe-а не зависит ни одно условие, нет подстановок и комментариев. В любой другой готовой
     строки нет: guard предлагает саму проверку с выводом в файл и `echo "EXIT=$?"`.
   - Guard видит `yarn workspaces run lint`, `yarn workspaces foreach … run lint`, `corepack pnpm@9 lint`, `npx eslint@9`, `vitest run --pool forks`.
   - `GATE_LONG_WAIT=1` стоит в блоке команды skill-а `epic-wave`, шаг 4, а не в `e2e-lock.cjs`: так его получает и run без lock-а e2e.
   - Значение переменной с любым именем в имя проверки не попадает.
   - Hook вместе с `GATE_LONG_WAIT=1` ждёт как hook: код был верен, не было test-а.
7. **`bin/heavy` на Windows** (из задания, сверх Ticket-а): записан известный предел. Очередь знает `cmd.exe` вокруг проверки, а не её саму. Если `heavy` убит,
   место, вероятно, освобождается, пока проверка ещё идёт. Это прочитано в устройстве libuv и на Windows не проверено. Простого исправления нет: pid самой проверки
   можно узнать только из списка всех процессов.

Из qmd: Ticket 550 (очередь), ADR-0115 (что обещают guard и `land`), Ticket worfy-adaptive-rules/08 (Verifier читает `bin/verify`), страницы
`gate-and-github.md` и `skills-agents-and-hooks.md`: их текст исправлен вместе с кодом.

После review (одна находка medium, четыре low):
- `pipefail` перед `if pnpm lint | grep -q error; then …; else echo clean; fi` превращал red lint в «clean». Test запускает строку как она есть и с
  `pipefail`, сравнивает вывод и требует, чтобы такой готовой строки не было.
- Номер пункта в rework ticket-е, два пункта с одним текстом: пункт 2 выше.
- Skill `owner-check` говорит, что при отказе «not ticked» строка уже записана, и что тогда делать.
- Опции vitest действуют только для vitest: `pnpm -r --bail lint` снова считается тяжёлой проверкой.

После второго review (одна находка medium, две low):
- Апостроф в комментарии прятал от guard-а `if` и `||` после него, и готовая строка снова печатала «clean» при red lint. Вместо списка опасных слов теперь
  список безопасных форм: незнакомая строка готовой не получает. Из-за этого без неё остались и безобидные строки, например с `$(…)` или с `| grep error`.
- `… | grep -q error; echo "found=$?"`: код `grep` не говорит о проверке, поэтому `grep` в список безопасных не входит. Сам нашёл ещё: `head` (green проверка
  кончается по SIGPIPE), `grep` в середине pipe-а, `eval`, `source`, чужой pipe до проверки, `$?` в цикле, `$'…'`. Все они в таблице test-а.
- Сравнение готовой строки с исходной на 2400 случайных строках, zsh и bash, red и green проверка: 275 строк с `pipefail`, другого вывода, кроме самого
  exit code, `time` и порядка строк, нет.
- Pass на rework при двух пунктах с одним текстом идёт тому, чей последний `owner-check` — fail; таких нет или несколько — note, ничего не записано.

Известный предел: два пункта с одним текстом, поменявшиеся местами при том же числе пунктов, не различить; если один из них удалён, берётся оставшийся.
Приложение передаёт hash текста, но не число пунктов, поэтому сдвиг таких пунктов до запуска skill-а тоже не виден.

Замечено, не сделано: guard не считает тяжёлой `env A-B=x tsc`; если два файла с одним номером есть в Epic-е самого run-а, чтение статусов хранит один статус
на номер и может писать строку в журнал при каждом чтении (видно в коде, не воспроизведено).

Не проверено: Windows, настоящая нехватка памяти (в test-ах её изображает переменная), e2e, `gate fast`, CI.
