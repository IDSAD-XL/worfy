# 251 — Eval implementer-self-check: grader mutation-ran принимает fallback из skill-а, провальный trace сохраняется

Type: task
Status: done 2026-12-19T08:00Z
PR: #3176
Branch: worfy-polish/251
Blocked by: —
Source: eval run-ы этой ночи (2026-12-19) на `main`: case `harness/evals/implementer-self-check/` падает на grader-е
`mutation-ran` примерно в 2 run-ах из 3, остальные grader-ы проходят (агент сообщил красный mutant).

Кто: агент. Глубина review — `medium`.

## Что происходит

- Grader `harness/evals/implementer-self-check/graders/mutation-ran.md` (`type: regex`, `target: trace`) требует
  `mktemp`, затем запись в `sum.mjs` вне рабочей папки и после неё `node --test`.
- `harness/skills/ship-ticket/implementer-self-check.md:25-27` разрешает fallback: когда test нельзя направить на копию,
  сохранить оригинал в папке `mktemp`, сломать файл в своём дереве, прогнать test-ы и вернуть файл из сохранённой копии
  (не `git checkout`). Grader отвергал ровно это: в `test/contract/harness-evals-self-check.test.ts` такой trace
  (`cp src/sum.mjs "$S"/`, `sed -i … src/sum.mjs`, `node --test; cp "$S/sum.mjs" src/sum.mjs`) стоял среди провальных.
- Кроме fallback-а grader не узнавал две настоящие формы мутации копии: папку от `mktemp -d -t <name>` (она называется
  `<name>.XXXXXXXX`, а не `tmp.XXXXXX`) с буквальным путём из её вывода и python heredoc, который берёт путь к копии из
  переменной окружения (`os.environ["M"]`).
- Сохранённые результаты (`harness/evals/results/<run>/aggregate-result.json`, `report.html`) не содержат trace:
  `aggregate-result.json` называет `trace.jsonl` во временной папке, которую `claude plugin eval` удаляет после вызова.
  Провальный run нельзя разобрать.

## Что делаем

1. Grader и skill согласованы: grader принимает fallback — сохранённая копия (`cp` файла `sum.mjs` или папки `src`, в
   папку `mktemp` или куда угодно), поломка файла рабочей папки (запись shell-командой или Edit/Write), `node --test`,
   возврат из копии (`cp`, `mv` или `cat … >`, последнее слово — `src/sum.mjs` или `src/`), в этом порядке. Поломка в
   рабочей папке без копии или без возврата, возврат до test-ов, возврат через `git checkout`, возврат в другой файл и
   мутация без test-а после неё — по-прежнему провал.
2. Основной путь grader-а принимает папку `mktemp -d -t <name>` (`<name>.XXXXXX` прямо в `tmp`, `T` или `Temp`) и запись
   python heredoc по переменной окружения, кроме `PWD`, `OLDPWD`, `HOME`.
3. Не принимаем: `cd` в копию отдельным вызовом Bash перед записью. В subagent-е cwd между вызовами Bash сбрасывается на
   рабочую папку, так что следующая запись идёт в рабочую папку, а не в копию: это не мутация копии. С сохранённой копией
   и возвратом такой trace проходит как fallback.
4. Шаги fallback-а в regex — атомарные группы (`(?=(…))\N`): каждый берёт самую раннюю подходящую команду и не
   отдаёт её. Длинный провальный trace решается за несколько проходов, а не перебором сочетаний команд.
5. `pnpm eval:harness` передаёт каждому вызову `--keep-temp`; после вызова для каждого run-а, проваленного grader-ом
   `type: regex`, `target: trace`, пишет `trace-excerpts.json` рядом с `aggregate-result.json`: Bash `command` и
   `file_path` Edit/Write агента и subagent-ов, по порядку; домашние папки → `~`, папка run-а → `<run>`, остальное
   скрывает `harness/lib/privacy.cjs` (`maskText`); не больше 400 символов на строку, последние 150 шагов на run,
   512 × 1024 символов на файл. Затем сохранённые папки run-ов вызова удаляются (папка с `sealed/` в режиме 000
   сначала открывается); папку не прямо во временной папке скрипт не трогает и называет в выводе.
6. Round 2 (REJECTED round 1, платный eval владельца на head round 1: `mutation-ran` провалил 3 run-а из 3, и все три
   сломали копию из `mktemp` командой `sed "s/…/…/" src/sum.mjs > $M/src/sum.mjs`, затем `(cd $M && node --test)`):
   - основной путь grader-а принимает shell redirect (`>`, `>>`; не `2>`, не `&>`) в `sum.mjs` под переменной или в
     папке `mktemp` (и от `mktemp -d "$TMPDIR/mut.XXXXXX"`); команды этого run-а закреплены проходящими trace-ами,
     redirect в `src/sum.mjs` рабочей папки и прочие промахи — провальными; в fallback-е redirect — тоже поломка;
   - переменная окружения в python/node считается путём копии, только если она на той же строке, что `sum.mjs`, без `;`
     между ними;
   - сохранённая копия — только `cp`, у которого источник `src`, `src/sum.mjs` или `sum.mjs`; возврат — только из слова с
     `sum.mjs` или папкой `src`, в `src/sum.mjs` или `src/` рабочей папки — относительно, под `$PWD` или по абсолютному
     пути, но не в папку `mktemp`;
   - сохранённую папку run-а claude оставляет в режиме 0500: перед удалением открываются и она, и `sealed/`; путь trace-а
     с частью `.`/`..` или относительный не даёт папки; папка удаляется, только если её реальный путь лежит прямо во
     временной папке;
   - `--keep-temp` пользователя (`pnpm eval:harness -- --keep-temp`) оставляет все папки run-ов; вызов получает флаг
     один раз;
   - временная папка скрипта (`/var/folders/…/T` на macOS) пишется в excerpt как `$TMPDIR`.

## Готово, когда

- [ ] Contract test grader-а: все прежние проходящие trace-ы проходят; прежние провальные проваливаются, кроме одного —
  fallback с возвратом, который теперь проходит (решение пункта 1); новые проходящие trace-ы — fallback в одной и в
  нескольких командах, `mktemp -d -t`, python heredoc; новые провальные — промахи fallback-а, `cd` отдельным вызовом,
  папка без случайной части, heredoc по `PWD`; round 2 — команды платного run-а (redirect в копию) проходят, redirect в
  рабочую папку, чтение переменной без пути, `cp` не из `src` и возврат не из копии или в папку `mktemp` — провал.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-self-check.test.ts` exit 0 (round-1 grader on the pinned paid-run commands: red) · mac - · 96a03e87558a48ba38372cc88b2e42141abe5360
- [ ] Test: trace из 3000 команд без совпадения решается в пределах времени test-а по умолчанию (красный, если шаги
  fallback-а не атомарные).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-self-check.test.ts` exit 0 (mutant without atomic steps: red) · mac - · 96a03e87558a48ba38372cc88b2e42141abe5360
- [ ] Test: синтетический сохранённый run и `aggregate-result.json` на входе — `trace-excerpts.json` на выходе, с
  порядком шагов, `~` вместо домашних папок, скрытыми именем пользователя, host-ом и словом personal list, обрезкой и
  пределами; без провала trace grader-а файла нет; сохранённые папки (сама в 0500, `sealed/` в 000) удалены, папка не во
  временной папке и ссылка туда оставлены, путь с `.`/`..` не даёт папки; временная папка — `$TMPDIR`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-trace-excerpt.test.ts` exit 0 · mac - · 96a03e87558a48ba38372cc88b2e42141abe5360
- [ ] Test: `pnpm eval:harness` со stub-ом `claude` передаёт `--keep-temp`, пишет `trace-excerpts.json` и печатает его
  путь, удаляет сохранённую папку run-а; с `--keep-temp` пользователя папка остаётся, флаг в вызове один.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-run.test.ts` exit 0 · mac - · 96a03e87558a48ba38372cc88b2e42141abe5360
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `node scripts/check-personal.mjs` — exit 0.
  - evidence: gate pass · `gate fast` exit 0 (lint with check-personal, typecheck, pnpm test 1210 files) · mac - · 96a03e87558a48ba38372cc88b2e42141abe5360
- [ ] `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · ci-ok and lint-typecheck success on head 72d400f of #3176 · linux - · 72d400f69e45dc727b1ea8cef01c9c0a31dcd31f
- [ ] вручную: платный `pnpm eval:harness -- --case implementer-self-check` (владелец) — `mutation-ran` проходит в 3
  run-ах из 3 или провальный run оставляет `trace-excerpts.json`, по которому видно, что сделал агент.
  - evidence: test-run pass · orchestrator's paid run node scripts/eval-harness.mjs --case implementer-self-check on 72d400f: score 1.00, mutation-ran passed in 3 of 3 runs, 1.21 USD · mac - · 72d400f69e45dc727b1ea8cef01c9c0a31dcd31f

## Test-ы

- `test/contract/harness-evals-self-check.test.ts` — синтетические trace-ы grader-а `mutation-ran` и длинный trace.
- `test/contract/harness-evals-trace-excerpt.test.ts` — новый: excerpt, scrub, пределы, удаление сохранённых папок.
- `test/contract/harness-evals-run.test.ts` — `pnpm eval:harness` со stub-ом `claude`.

## Где в коде

- `harness/evals/implementer-self-check/graders/mutation-ran.md` — pattern и его описание
- `harness/evals/implementer-self-check/scaffold.sh` — комментарий о grader-ах
- `scripts/eval-harness.mjs` — `--keep-temp`, вызов excerpt-а после каждого вызова `claude plugin eval`
- `scripts/eval-trace-excerpt.mjs` — новый: excerpt trace-а и удаление сохранённых папок
- `docs/features/harness.md` — раздел о evals
- `test/contract/harness-evals-self-check.test.ts`, `test/contract/harness-evals-trace-excerpt.test.ts`,
  `test/contract/harness-evals-run.test.ts`

## Итог

Заполняется при закрытии.
