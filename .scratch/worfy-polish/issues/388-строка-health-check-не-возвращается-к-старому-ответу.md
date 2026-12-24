# 388 — Строка Health check не возвращается к ответу, полученному до исправления

Type: task
Status: done 2026-12-24T15:11Z
PR: #3390
Branch: worfy-polish/388
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24, подтверждено красным test-ом (scan First run и qmd, блок A)

Кто: агент. Глубина review — `medium`.

## Что происходит

После Update worfy сам ставит Harness, пока идёт первая проверка. Проверка уже прочла старую версию и ждёт ответа о входе; установка кончается раньше.
`recheckNow` (`src/main/first-run/health-reports.ts`) отбрасывается, потому что строки ещё нет, а `setChecks` кладёт старый ответ. Строка Harness остаётся
«Failed, 1.1.0 → 1.2.0», хотя Harness уже новый, пока окно не получит focus через 5 минут или человек не нажмёт «Check again». То же, если установка
совпала с «Check again»: `setChecks` заменяет строку, проверенную позже начала этой проверки.

## Что делаем

- Ответ проверки не заменяет строку, которую перепроверили после её начала.
- `recheckNow` до первой проверки не теряется: после неё строка показывает состояние после изменения, и строка при этом одна.
- То же правило для строк сети (`checkNetwork`), если у них есть тот же случай; нет — сказать в «Итоге», почему.

## Готово, когда

- [x] Test-ы: установка кончилась во время первой проверки; установка кончилась во время «Check again». Красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/health-reports.test.ts test/contract/health-harness-row.test.ts --repeats 9` exit 0 · mac - · c90730a562ede7a052d097cd9408e304523bba31
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/health-reports.test.ts test/contract/health-harness-row.test.ts --repeats 9` exit 0 · mac - · 0fe001b9c459da908356677ebc357f80d6527bbd
- [x] Test: проверка, начатая после перепроверки, строку заменяет, как прежде.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/health-reports.test.ts test/contract/health-harness-row.test.ts --repeats 9` exit 0 · mac - · c90730a562ede7a052d097cd9408e304523bba31
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/health-reports.test.ts test/contract/health-harness-row.test.ts --repeats 9` exit 0 · mac - · 0fe001b9c459da908356677ebc357f80d6527bbd
- [x] Прежние test-ы First run и Health check зелёные, mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 42 test files that use first-run, exit 0; 25 mutants red · mac - · c90730a562ede7a052d097cd9408e304523bba31
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 44 test files of first-run and its users, exit 0; 35 mutants red · mac - · 0fe001b9c459da908356677ebc357f80d6527bbd
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3386 · - - · 717fe9a6b33327d07e9cd7d5ed8c7b5515e2ff87

## Где в коде

- `src/main/first-run/health-reports.ts`

## Итог

- **Правило** (`src/main/first-run/health-reports.ts`): из двух ответов для одной строки остаётся тот, чья проверка началась позже, а не тот, что
  кончился последним. Порядок даёт номер: `begin()` выдаёт следующий, когда начинается полная проверка, перепроверка строки или запуск строк сети и
  когда feature сообщает о сбое или о том, что снова работает.
- **Часы** порядок не решают: ни равное время, ни часы, переведённые назад, на него не влияют. Время осталось там, где речь о времени: 5 минут для focus
  окна, минута между перепроверками после сбоя, `checkedAt`. Часы, переведённые назад, могут только отложить эти две перепроверки, как и раньше.
- **`recheckNow` до первой проверки** выполняется, но строки не создаёт: ответ ждёт первую проверку, и она ставит одну строку. До конца первой проверки
  отчёта по-прежнему нет (обещание тикета 172). Номер берётся при вызове: перепроверки, которые ждут идущую, выполняются все, по очереди.
- **Отчёт после действия First run** берёт номер перед своими проверками, а не перед действием (`checking` в `src/main/first-run/actions.ts`). Harness,
  установленный из version popover во время этих проверок, остаётся новым. «The last attempt failed: …» в строке остаётся, пока её проверка не пройдёт.
- **«Sign in…» строки gh** ничего не проверяет, поэтому отчёт не меняет: раньше он возвращал старые строки и стирал сообщения о сбоях.
- **Более старая полная проверка**, закончившись последней, не меняет ни строк, ни их списка, ни `checkedAt`.
- **Строки сети:** тот же случай есть, правило то же. Более старый запуск ничего не меняет после более нового; запуск, который кончился ошибкой, новым не
  считается, и ответ более старого после него остаётся.
- **`reportOk` во время перепроверки:** её более ранний `fail` больше не ложится поверх «works again».

Что стоит знать:

- Перепроверка, начатая после проверок действия, заменяет строку целиком, как и раньше, вместе с «The last attempt failed: …». Следующая полная проверка
  вернёт эту подсказку, если строка всё ещё не проходит.
- Перепроверяется только строка Harness. «Harness dependencies» после установки по-прежнему ждёт следующей полной проверки.

35 mutant-ов, все красные. Случайные порядки проверок с постоянным seed — в `test/contract/health-reports.test.ts`. gate fast не запускался: полный run
делает CI. Живой Update приложения не проверялся.
