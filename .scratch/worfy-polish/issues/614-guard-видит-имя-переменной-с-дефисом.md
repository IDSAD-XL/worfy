# 614: Guard видит push за именем переменной с дефисом

Type: task
Status: open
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
  - evidence: test-run pass · the shared list env-commands.ts: 65 cases red on the old code in vitest, 1 in land-docs-queue.test.sh; 23 mutants red · mac - · 9da753f278bad88c2b311cd53a51da9574afc338
  - evidence: test-run pass · 37 .test.sh files that name a changed file, plugin-neutral, start-context and hook-cost among them, and 49 vitest files: exit 0 · mac - · 9da753f278bad88c2b311cd53a51da9574afc338
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.

## Итог

- **До кода.** Один запрос qmd: решения против этого нет. Близкое — `docs/features/auto-approval.md`, `docs/features/product-session.md` и Ticket `audit-2026-12-21/02` (значения опций обёрток).
- **1. Приложение.** Сам пример `env A-B=x git push` уже отвергался: это сделано в 606 после review. Остальные правила `env` не соблюдались, и push проходил:
  `env -S "A-B=x git push"`, `env -S "-u X git push"`, `env A=/bin/nice B-C=x git push`, `env -a name git push`, `env --split "git push"`, `env $(cat .env) git push`. Теперь слова после `env` читает одна функция,
  `src/main/agent/env-words.ts`: опции (в связке, со значением, длинные и по началу имени), `--`, текст `-S` по правилам `env`, потом все слова с `=`. Ею пользуются `product-guard.ts` и `auto-approve/policy.ts`;
  `harness/lib/scheduled-run-command.mjs` собран заново.
- **Прочитать нельзя** (неизвестная опция, текст `-S`, который `env` сам не примет): Product Session и запуск по Schedule получают отказ, auto-approval ждёт владельца, guard Harness-а отвергает то, что похоже на merge, push или
  отметку, а остальное пропускает. Это прежние правила каждого места для нечитаемой команды.
- **Слово, которое подставляет shell** (`$(cat .env)`, `$VARS`), после `env` считается переменными: судится то, что за ним. `env $(cat .env) node x.js` по-прежнему разрешён.
- **2. Harness.** В `guard.mjs` та же функция `pastEnv`: импортировать файл приложения guard не может. Она действует во всех разделах, которые читают команду за обёртками. Заодно `sudo env -S "sudo gh pr merge" 1 --admin` не
  проходит мимо запрета merge.
- **Один список** — `test/env-commands.ts`: команды, которые `env` запускает, нечитаемые и обычные. Его читают test-ы product-guard, auto-approval, собранного модуля и guard-а (`test/contract/env-commands.test.ts`). Список сверен с
  настоящим `env` macOS командой `echo`: он запускает всё, кроме опций GNU, `=x` и строки с `-P /usr/bin`, где он не нашёл `echo`; нечитаемые строки отвергает.
- **Стало разрешено:** `env -S "echo a; git push"`. `env` не shell, и `;` для него буква; проверено настоящим `env`.
- **3. `land`.** Верно только для документов через git-lfs: остальной push идёт без hook-ов с 606. Когда такой push останавливает `pre-push`, `land` называет файл hook-а, говорит, зачем он запускается, и что сделать. Отказ самого
  remote на hook не списывается. Ни один hook не обходится.
- **Красные до правки:** 65 test-ов из списка, один в `land-docs-queue`. **Mutant-ы: 23, все красные.** Один сначала выжил (`#` в тексте `-S`), в список добавлена строка.
- **Проверки, exit 0:** 37 shell test-ов (все, которые называют изменённый файл, и `plugin-neutral`, `start-context`, `hook-cost`); 49 файлов vitest, которые называют изменённые файлы или сканируют репозиторий; четыре файла с
  новыми test-ами с `--repeats 9`; проверка типов; eslint изменённых файлов.

Известные пределы:
- GNU `env` на этом Mac нет: его опции взяты из документации, а не проверены запуском.
- `sudo A-B=x git push` проходит: `sudo` тоже берёт слова с `=`. Это не `env`, в этом Ticket-е не менялось.
- Программа, которую подставляет shell (`env $(echo git) push`), не видна, как и без `env`.
