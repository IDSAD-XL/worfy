# 251 — Eval implementer-self-check: grader mutation-ran принимает fallback из skill-а, провальный trace сохраняется

Type: task
Status: claimed 2026-12-19T06:49Z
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

## Готово, когда

- [ ] Contract test grader-а: все прежние проходящие trace-ы проходят; прежние провальные проваливаются, кроме одного —
  fallback с возвратом, который теперь проходит (решение пункта 1); новые проходящие trace-ы — fallback в одной и в
  нескольких командах, `mktemp -d -t`, python heredoc; новые провальные — промахи fallback-а, `cd` отдельным вызовом,
  папка без случайной части, heredoc по `PWD`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-self-check.test.ts` exit 0 · mac - · 1846d81fde5f84e9a2de13ccb530fb2713586ee4
- [ ] Test: trace из 3000 команд без совпадения решается в пределах времени test-а по умолчанию (красный, если шаги
  fallback-а не атомарные).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-self-check.test.ts` exit 0 (mutant without atomic steps: red) · mac - · 1846d81fde5f84e9a2de13ccb530fb2713586ee4
- [ ] Test: синтетический сохранённый run и `aggregate-result.json` на входе — `trace-excerpts.json` на выходе, с
  порядком шагов, `~` вместо домашних папок, скрытыми именем пользователя, host-ом и словом personal list, обрезкой и
  пределами; без провала trace grader-а файла нет; сохранённые папки удалены, папка не во временной папке оставлена.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-trace-excerpt.test.ts` exit 0 · mac - · 1846d81fde5f84e9a2de13ccb530fb2713586ee4
- [ ] Test: `pnpm eval:harness` со stub-ом `claude` передаёт `--keep-temp`, пишет `trace-excerpts.json` и печатает его
  путь, удаляет сохранённую папку run-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-run.test.ts` exit 0 · mac - · 1846d81fde5f84e9a2de13ccb530fb2713586ee4
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `node scripts/check-personal.mjs` — exit 0.
  - evidence: gate pass · `gate fast` exit 0 (lint, typecheck, pnpm test 1210 files; check-personal in lint) · mac - · 1846d81fde5f84e9a2de13ccb530fb2713586ee4
- [ ] `ci-ok` зелёный на head PR.
- [ ] вручную: платный `pnpm eval:harness -- --case implementer-self-check` (владелец) — `mutation-ran` проходит в 3
  run-ах из 3 или провальный run оставляет `trace-excerpts.json`, по которому видно, что сделал агент.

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
