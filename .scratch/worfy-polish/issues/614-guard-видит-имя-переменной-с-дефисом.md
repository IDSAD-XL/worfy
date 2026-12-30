# 614: Guard видит push за именем переменной с дефисом

Type: task
Status: done 2026-12-30T21:58Z
PR: #3700
Blocked by: None — can start immediately
Source: остаток worfy-polish 606 (review)

Кто: агент. Глубина review — `high`. Номера строк — по веткам Wave 67 (batch 69), места искать по словам.

## Что получает человек

Schedule и Autopilot не отправят commit-ы в обход правил через `env A-B=x git push`.

## Что строить

1. `src/main/agent/product-guard.ts:552` и `src/main/agent/auto-approve/policy.ts:540`: `env A-B=x git push` проходит. `env` принимает любое имя до `=`, shell — нет. Разбирать слова после `env` по правилам `env`: всё с `=` до первого слова без него — переменные; ключи `-i`, `-u NAME`, `-S`, `--` учтены.
2. То же место в hook-ах Harness-а (`harness/hooks/`): проверить теми же строками, общий набор fixture-ов.
3. `harness/bin/land:1929`: push документов идёт с pre-push hook-ом Project-а, и husky 8 останавливает его в новом worktree без `node_modules`. Сказать в отказе, чей hook остановил и что сделать; сам hook не обходить.

По каждому пункту: сначала красный test. Красным не стал — пункт неверен, в «Итог» — почему, и код не меняется.

## Где в коде

- места из списка
- `docs/features/auto-approval.md` и русская страница, если меняется сказанное там

## Готово, когда

- [ ] На каждый верный пункт — test, красный без правки, и mutant в «Итог».
  - evidence: test-run pass · the final tests on the old code: 103 cases red in vitest, 8 in guard-merge.test.sh, 4 in land-docs-queue.test.sh; 45 mutants red · mac - · 9b009226e781b51dcdc847c4a7aea7d00af7dac4
  - evidence: test-run pass · 37 .test.sh files that name a changed file, plugin-neutral, start-context and hook-cost among them, and 49 vitest files: exit 0 · mac - · 9b009226e781b51dcdc847c4a7aea7d00af7dac4
  - evidence: review pass · PR #3694 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: review pass · PR #3694 · - - · 98bce1f6428a0cc0d966bd4b5a6da9fbcbaa3090

## Итог

- **До кода.** Один запрос qmd: решения против этого нет. Близкое — `docs/features/auto-approval.md`, `docs/features/product-session.md` и Ticket `audit-2026-12-21/02` (значения опций обёрток).
- **1. Приложение.** Сам пример `env A-B=x git push` уже отвергался: это сделано в 606 после review. Остальные правила `env` не соблюдались, и push проходил:
  `env -S "A-B=x git push"`, `env -S "-u X git push"`, `env A=/bin/nice B-C=x git push`, `env -a name git push`, `env --split "git push"`, `env $(cat .env) git push`. Теперь слова после `env` читает одна функция,
  `src/main/agent/env-words.ts`: опции (в связке, со значением, длинные и по началу имени), `--`, текст `-S` по правилам `env`, потом все слова с `=`. Ею пользуются `product-guard.ts` и `auto-approve/policy.ts`;
  `harness/lib/scheduled-run-command.mjs` собран заново.
- **Прочитать нельзя** (неизвестная опция, текст `-S`, который `env` сам не примет): Product Session и запуск по Schedule получают отказ, auto-approval ждёт владельца, guard Harness-а отвергает то, что похоже на merge, push или
  отметку, а в остальных разделах пропускает опции по одному слову, как раньше, и судит то, что осталось (`env --file=.env git reset --hard`).
- **Слово, которое подставляет shell** (`$(cat .env)`, `$VARS`, `"${ENVS[@]}"`, `"$@"`, `$A$B`, `${V:-}`), после `env` считается переменными и опциями: судится то, что за ним, и опции за ним читаются снова (`env $V -u X git push`).
  `env $(cat .env) node x.js` по-прежнему разрешён.
- **Два `env`.** `env --unset git push` на macOS запускает `git push` (это `-u nset`), у GNU — `push`. Такая команда читается обоими способами, отказ любого из них решает.
- **`sudo`** тоже берёт любое имя до `=`: `sudo A-B=x git push` получает отказ, `sudo A-B=x git status` проходит.
- **2. Harness.** В `guard.mjs` та же функция `pastEnv`: импортировать файл приложения guard не может. Она действует во всех разделах, которые читают команду за обёртками. Заодно `sudo env -S "sudo gh pr merge" 1 --admin` не
  проходит мимо запрета merge.
- **Один список** — `test/env-commands.ts`: команды, которые `env` запускает, нечитаемые и обычные. Его читают test-ы product-guard, auto-approval, собранного модуля и guard-а (`test/contract/env-commands.test.ts`). Список сверен с
  настоящим `env` macOS командой `echo`: он запускает всё, кроме опций GNU, `=x` и строки с `-P /usr/bin`, где он не нашёл `echo`; нечитаемые строки отвергает.
- **Стало разрешено:** `env -S "echo a; git push"`. `env` не shell, и `;` для него буква; проверено настоящим `env`.
- **3. `land`.** Верно только для документов через git-lfs: остальной push идёт без hook-ов с 606. Когда такой push остановлен, `land` печатает причину и называет файл hook-а, который, скорее всего, его остановил, и что сделать.
  «Скорее всего» — потому что связь, оборванная посреди push, даёт тот же exit code. Отказ remote, недоступный remote и Project без hook-а на hook не списываются. Ни один hook не обходится.
- **Красные до правки** (последние test-ы на старом коде): 103 в vitest, 8 в `guard-merge`, 4 в `land-docs-queue`. **Mutant-ы: 45, все красные** (38 на чтение `env`, 7 на `land`).
- **Проверки, exit 0:** 37 shell test-ов (все, которые называют изменённый файл, и `plugin-neutral`, `start-context`, `hook-cost`); 49 файлов vitest, которые называют изменённые файлы или сканируют репозиторий; четыре файла с
  новыми test-ами с `--repeats 9`; проверка типов; eslint изменённых файлов.

Известные пределы:
- GNU `env` на этом Mac нет: его опции взяты из документации, а не проверены запуском.
- Программа, которую подставляет shell (`env $(echo git) push`), не видна, как и без `env`.
- `--unset` внутри текста `-S` читается только по GNU.
- `env -S "command -v vitest"` при нехватке памяти получает отказ как тяжёлая проверка.
