# 259 — Ответ gate-а в приложении по тем же правилам, что `bin/verify`, и fingerprint в конце run-а

Type: bug
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: worfy-polish/259
Blocked by: —
Source: max-review 2026-12-21 (Orchestrator) — вердикт REJECTED по Epic-у worfy-adaptive-rules, Consider: gate.mjs
(Opus) и src/main/gate/state.ts (Opus, вне diff-а).

Кто: агент. Глубина review — `medium`.

## Что происходит

- `bin/verify` зовёт green только verdict про tree как он есть сейчас: `worktree` тот же, `tree` равен fingerprint-у
  сейчас, `run` совпадает со start marker-ом `started-<tag>.json` (`harness/bin/verify:6-25`, проверки `:104-110`).
- Приложение читает тот же `verdict-<tag>.json` иначе (`src/main/gate/state.ts:575-590`, `readVerdictFile`
  `:183-202`): проверяет `worktree` и `head`, но не `tree` и не start marker. Схема файла их даже не называет
  (`src/main/gate/state.ts:155-167`). Поэтому после правки без commit-а или во время нового run-а Node и Ticket
  показывают green, а `bin/verify` в том же tree отвечает `stale` или `interrupted`. Файл, который не взят,
  отправляет чтение к строкам `[gate]` в transcript-ах (`src/main/gate/state.ts:612-624`).
- Gate берёт fingerprint tree-а один раз, в начале run-а (`harness/hooks/gate.mjs:1002`), и пишет его в verdict
  (`harness/hooks/gate.mjs:394`). Файл, изменённый во время run-а и возвращённый назад до его конца, даёт green: test-ы
  видели одно содержимое, fingerprint — другое, совпавшее с итоговым. Изменение без возврата ловится (fingerprint
  сейчас другой), с возвратом — нет.

## Что делаем

1. Gate берёт fingerprint ещё раз перед записью verdict-а (`writeVerdict`, `harness/hooks/gate.mjs:379`). Не совпал с
   начальным — verdict пишется с `tree: null` и причиной «the worktree changed during the run»; `bin/verify` на нём
   отвечает `stale`, как на любой verdict без `tree`. Сигнальный путь (`gate.mjs:992-998`) не меняется.
2. `src/main/gate/state.ts` принимает green из файла только когда `bin/verify` дал бы `green` и `current: true`: тот же
   `tree` (fingerprint считается так же, как `treeFingerprint` в `harness/hooks/gate-paths.mjs:105`) и тот же `run`,
   что в `started-<tag>.json`. Иначе — `none` с `source: 'file'` («нет данных», никогда не green), и чтение не уходит
   дальше к строкам `[gate]` в transcript-ах: старый green из transcript-а не должен заменить отвергнутый verdict.
3. Решение ticket-а: red и unverified из файла показываются как сейчас, без fingerprint-а — не-green ответ не ведёт к
   merge, а git в main process для каждого worktree на каждое чтение стоит времени. Fingerprint — только для green.
4. git для fingerprint-а — асинхронно (как `listWorktrees`, `src/main/gate/state.ts:478`), main process не ждёт.
5. Правило «что такое current verdict» — одно: либо общий модуль, который читают и `bin/verify`, и приложение, либо
   contract test, который гоняет оба на одном tree и сравнивает. Выбор — в PR.

## Готово, когда

- [ ] Test: gate run, во время которого файл изменён и возвращён — verdict без `tree`, `bin/verify` отвечает `stale`.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-verdict.test.sh` exit 0 · mac - · 39e9b68ff002ab0756043dd841f222a59c68ff1c
  - evidence: review pass · PR #3246 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: green verdict, потом правка файла без commit-а — приложение показывает `none`, не green.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/gate-state.test.ts` exit 0 · mac - · 39e9b68ff002ab0756043dd841f222a59c68ff1c
  - evidence: review pass · PR #3246 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: green verdict и start marker другого run-а — приложение показывает `none`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/gate-state.test.ts` exit 0 · mac - · 39e9b68ff002ab0756043dd841f222a59c68ff1c
  - evidence: review pass · PR #3246 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test: на одном tree приложение и `bin/verify` не расходятся в green (green+current ↔ green).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/gate-verify-agreement.test.ts --repeats 9` exit 0 · mac - · 39e9b68ff002ab0756043dd841f222a59c68ff1c
  - evidence: review pass · PR #3246 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Mutant: второй fingerprint в gate убран; проверка `tree` в `state.ts` убрана — test-ы выше красные.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-verdict.test.sh` and `node scripts/vitest-electron.mjs test/unit/gate-state.test.ts` exit 1 with each mutant · mac - · 39e9b68ff002ab0756043dd841f222a59c68ff1c
  - evidence: review pass · PR #3246 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] `docs/features/gate-and-github.md` называет второй fingerprint и правило приложения.
  - evidence: commit pass · worfy-polish/259: the app shows a green verdict only while bin/verify calls it current; the gate tells a worktree changed during the run · - - · 39e9b68ff002ab0756043dd841f222a59c68ff1c
  - evidence: review pass · PR #3246 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0 через gate fast; `node scripts/check-personal.mjs` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Тесты

- `harness/hooks/tests/gate-verdict.test.sh` — fingerprint в конце run-а (изменение и возврат файла скриптом проверки
  в fixture-е).
- `test/unit/gate-state.test.ts` — green не current → `none`, без перехода к transcript-у.
- Contract test приложение против `bin/verify` на одном tree (если выбран не общий модуль).

## Где в коде

- `harness/hooks/gate.mjs` — второй fingerprint перед `writeVerdict`
- `harness/hooks/gate-paths.mjs` — `treeFingerprint`, если правило выносится в общий модуль
- `harness/bin/verify` — если правило выносится в общий модуль
- `src/main/gate/state.ts` — `fromFile`, `readVerdictFile`, схема verdict-а
- `docs/features/gate-and-github.md`
- `harness/hooks/tests/gate-verdict.test.sh`, `test/unit/gate-state.test.ts`

## Итог

Приложение показывает green из файла только тогда, когда `bin/verify` ответил бы `green` и `current: true`.

- **Правило — contract test, не общий модуль** (пункт 5). `treeFingerprint` в Harness ждёт git синхронно, main process так
  нельзя; поэтому `src/main/gate/fingerprint.ts` считает то же асинхронно, а `test/contract/gate-verify-agreement.test.ts`
  после настоящего run-а gate-а сравнивает оба ответа в 19 случаях. `harness/bin/verify` не менялся.
- **`--no-renames` в общем расчёте.** Gate и `bin/verify` зовут один `treeFingerprint`, приложение передаёт те же флаги. Без
  флага `diff.renames=copies` и смена одного mtime давали у приложения другой diff и ложное «no data». Verdict прежнего
  gate-а при переименованном в index файле один раз станет `stale`.
- **Без test-а.** Предел 10 с у git в `src/main/gate/fingerprint.ts` и сверка числа прочитанных байтов с размером файла:
  для первого нужен зависший git, для второй — файл, растущий ровно во время чтения. Дешёвого честного test-а нет.
- **Второго fingerprint-а мало.** Файл, изменённый и возвращённый до конца run-а, даёт два равных fingerprint-а. Поэтому gate
  ещё запоминает размер, время записи (mtime) и время изменения (ctime) каждого tracked и untracked файла и сверяет их в
  конце. ctime нужен для файла, возвращённого вместе с mtime (`cp -p`, `sed -i` с копией и `mv`). Причина в verdict-е
  называет первый такой файл. Цена: скрипт проверки, который на каждом run-е переписывает tracked файл тем же содержимым, не получит
  current verdict, пока не перестанет это делать.
- **Кэш green.** Run, во время которого worktree изменился, в кэш ничего не пишет: иначе следующий run ответил бы из кэша
  green с `current: true` о содержимом, которого test-ы не видели.
- **Transcript-ы.** Строка `[gate] green` считается, только если gate не оставил для worktree ни verdict-а, ни start marker-а
  (gate старше этих файлов). Red и unverified из transcript-а читаются как раньше.
- **Стоимость чтения.** git запускается только для green, у которого совпали HEAD и `run`: `git diff` и `git ls-files`
  одновременно, main их не ждёт; `.git/index` они не переписывают (ADR-0110).
- **Старый Harness.** Файл без `run` и `tree` читается: red и unverified показываются, green — нет, как у `bin/verify` (`stale`).
