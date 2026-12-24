# 373 — Schedules: run на Codex тоже ждёт Allow перед любой записью на GitHub

Type: task
Status: done 2026-12-24T03:46Z
PR: #3369
Branch: worfy-polish/373
Blocked by: 369
Source: отчёт агента и review тикета 369, 2026-12-24

Кто: агент. Глубина review — `medium`.

## Что происходит

На Claude Code после 369 любая запись run-а на GitHub ждёт Allow. На Codex guard Harness-а останавливает только `git push` и `gh pr create`: `gh pr comment`,
`gh pr review`, `gh pr merge` и пишущий `gh api` уходят сами.

## Что делаем

- Guard run-а на Codex судит команду тем же правилом, что `scheduledRunCommand`: одно правило, а не вторая копия, или копия с test-ом, который держит их равными.
- Чтение идёт без вопроса. Отказ и ожидание — как у push-а на Codex сейчас.
- Остаток review тикета 369 (`src/main/agent/product-guard.ts`):
  - Много незакрытых `((` читаются за квадратичное время, и main process стоит (117 KB — 16 с): `arithmeticEnd`, дошедший до конца текста, больше в этом тексте не вызывается.
  - Mutation не проходит как чтение: `\"""` внутри block string, незакавыченный `$` после query, `query=$'…\n…'`. Первые два до 369 ждали Allow.
  - `cmd /c git commit -m "… gh pr merge 1"` не ждёт: при склейке слов кавычки сохраняются.

## Готово, когда

- [x] Test: общий список команд даёт на Codex и на Claude Code один ответ.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/product-guard.test.ts test/unit/scheduled-rule-build.test.ts test/contract/scheduled-run-writes.test.ts` exit 0 · mac - · 4c315597b650074d01479dd2fdbb46672e520092
- [x] Test: comment, review, merge и пишущий `gh api` ждут Allow; чтение идёт.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-merge.test.sh` exit 0 · mac - · 4c315597b650074d01479dd2fdbb46672e520092
- [x] Test: остаток review тикета 369 — время на незакрытых `((`, три формы mutation, `cmd /c` с текстом в кавычках, сдвиг `<<` внутри `((…))`, предел глубины незакрытых `$(`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/product-guard.test.ts` exit 0 · mac - · 4c315597b650074d01479dd2fdbb46672e520092
- [x] `docs/features/schedules.md` говорит то же. Mutant-ы красные.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 4c315597b650074d01479dd2fdbb46672e520092
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3363 · - - · 0f9788cb65153df5a8fb77cd63b34c537ee5ca09

## Где в коде

- `harness/hooks/` (guard run-а на Codex), `src/main/agent/product-guard.ts`, `src/main/schedules/approval.ts`

## Итог

Run на Codex теперь сам ничего не пишет на GitHub: guard Harness-а отказывает не только в `git push` и `gh pr create`, но и в comment, review,
merge, issue, пишущем `gh api`, `curl` к github.com. Ждать Codex не умеет, поэтому это отказ, как у push-а раньше: commit-ы остаются на ветке, а
текст, который ушёл бы на GitHub, run показывает в последнем сообщении. Правила в журнале guard-а: `scheduled-push` и новое `scheduled-write`.
Чтение идёт без вопроса. Autopilot и Session с человеком пишут как раньше.

**Как guard получает правило.** Из трёх способов выбран файл, собранный из исходника: `node scripts/build-scheduled-rule.mjs` собирает
`scheduledRunCommand` со всем, что ей нужно, в один модуль `harness/lib/scheduled-run-command.mjs` без import-ов.
- Копия, которую держит общий список команд, разошлась бы на команде не из списка, а разбор занимает около 900 строк.
- Общий файл в `harness/` на простом JavaScript потерял бы строгие типы и утащил бы туда чтение `gh api` и `curl`, которым пользуется и
  `src/shared/agent/continue-plan.ts`.
- Собранный файл не может разойтись незаметно: `test/unit/scheduled-rule-build.test.ts` собирает его заново и сравнивает целиком. Цена: после
  правки правила, а иногда и после обновления vite, script надо запустить.

Guard спрашивает правило раньше остальных своих разделов: у hook-а 30 с на всё, и длинная команда не должна потратить их до ответа. Модуль не
загрузился или команда не прочиталась — отказ. На Windows hook Codex-а не говорит, какой shell запустит команду, поэтому она читается и как
PowerShell, и как Bash; ждёт, если запись нашло любое из чтений.

**Остаток review тикета 369.**
- Время: 120 000 символов `((` читались 10,7 с, теперь меньше 60 мс. Ticket предлагал не вызывать `arithmeticEnd` после того, как он дошёл до
  конца текста. Так нельзя: в `((echo hi # don't\n) ; ls)` он доходит до конца из-за апострофа, и следующий `$((1 << 2))` стал бы
  here-document-ом, который прячет `git push` за ним. Вместо этого запоминается, где закрывается каждая скобка, и текст читается один раз.
- Так же, за квадрат, читались ещё `case` подряд, кавычки в GraphQL и знаки `=` в PowerShell, а `find -exec find -exec …` — за степень двойки.
  Исправлено. Общий предел: команда, которой нужно прочитать больше десяти своих длин, ждёт.
- Mutation: `\"""` в block string, `$MORE` и `$(…)` рядом с query, переводы строк в `$'…'`. Переменная как значение внутри query
  (`number: $PR`) чтением и остаётся.
- `cmd /c git commit -m "… gh pr merge 1"` не ждёт; `cmd /c "a & gh pr merge 1"` ждёт.
- Test-ы на сдвиг `<<` и на предел глубины `$(`.

Прежний guard Codex-а видел push за словами, которых общее правило не знало: `function f {`, `coproc`, `noglob`, `repeat`, `stdbuf`, `fish -c`,
`pwsh -EncodedCommand`. Правило теперь знает их и `sudo -u`, а с ним и Claude Code, и Product Session. Старое и новое чтение сравнены на 355 936
текстах из docs, Harness, `.scratch` и test-ов: разошлись только на этих словах и на `cmd /c`.

Чего guard не видит, как и раньше: script, который сам зовёт `gh`, программу в переменной (`$GH pr comment`), запись через MCP server. Без Harness
run на Codex не держит ничто.

**Раунд 1 review.**
- Новый модуль не был назван в `harness/evals/lib/coverage.json`, и `test/contract/harness-evals-run.test.ts` падал; теперь назван.
- `$(true)git push`, `git push$(true)` и push после пустой пары обратных кавычек снова ждут, и в Product Session тоже: слова читаются ещё раз без
  неизвестного текста, и ждёт то, что нашло любое из двух чтений. Поэтому `gh pr co$(echo mment)` не сходит за `gh pr co`.
- В run-е на Codex вход shell-инструмента без `command`, с `null` или `[]` получает отказ.

54 mutant-а красные; один равнозначен (без проверки `closes.has` скобки ищутся второй раз с тем же ответом). gate fast не запускался: полный run делает
CI. Windows и настоящий Codex здесь не проверялись.
