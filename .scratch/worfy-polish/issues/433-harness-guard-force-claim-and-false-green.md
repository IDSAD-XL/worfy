# 433 — Harness: guard останавливает `checkout -f`, `claim` не трогает примеры, gate не отвечает green без test-ов

Type: task
Status: done 2026-12-25T16:09Z
PR: #3468
Branch: worfy-polish/433
Blocked by: —
Source: scan harness, 2026-12-25; все пункты показаны красными test-ами на ee1f15a52

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. Agent с правками в worktree выполняет `git checkout -f main` или `git switch --discard-changes main`, guard молчит, правки пропадают. `git reset --hard` и `git checkout -f .` он останавливает. `harness/hooks/guard.mjs:323-333`, `destroysWork`: у `checkout` смотрится только путь вида `.`, `switch` не проверяется. Отказ для `checkout` и `switch` с `-f`, `--force`, `--discard-changes`, также в склеенных коротких опциях. Имя ветки, которое содержит `-f`, и значение другой опции (`-b fix/x`, `-bfix/x`) отказа не дают.
2. `ticket claim --branch` переписывает строку `Branch:` в примере внутри code block, а в header ничего не пишет: вторая Session тоже получает exit 0, и двое работают над одним ticket-ом. `--repo` так же переписывает `Repo:` в любом разделе. `harness/bin/ticket:866-868`, `headerLineAt`. Чтение (`branchOf`, 849-857) и запись должны видеть одну и ту же строку.
3. Gate отвечает green, не запустив test-ы пакета, если `pnpm-workspace.yaml` записан не так, как он ждёт: комментарий после записи или внутри списка, список без отступа, `packages: [...]`. `harness/hooks/gate-resolve.mjs`, `workspaceGlobs()`. Эти записи читаются; запись, которую gate не понял, даёт «not verified» с причиной, а не green.
4. После green незакоммиченная правка корневого файла настроек (`tsconfig.base.json`) ломает test пакета, а gate отвечает green из cache. Решение Orchestrator-а: ответ из cache не должен быть green для дерева, которое отличается от проверенного; fingerprint учитывает и изменённые файлы корня, которые не лежат ни в одном пакете. Посмотри, что `docs/features/gate-and-github.md` говорит о fingerprint, и сохрани цену: правка только документов или ticket-ов не должна сбрасывать cache, если сейчас не сбрасывает.

Комментарии в `harness/` (и в test-ах) не называют ticket-ов worfy и путей его исходников.

## Готово, когда

- [x] Test-ы на каждый пункт в `harness/test`, красные без исправления; прежние test-ы guard, ticket, gate и verify зелёные; mutant-ы красные.
  - evidence: test-run pass · `bash harness/{hooks,bin}/tests/*.test.sh` on 40 files of gate, guard, ticket, epic-status and verify exit 0, the 4 changed ones 9 times, 37 mutants red · mac - · 1a55f97be
  - evidence: test-run pass · `bash harness/{hooks,bin}/tests/*.test.sh` after the review on the 12 gate files, verify and plugin-neutral exit 0, gate-scope 9 times, 4 more mutants red · mac - · 8ae8e428e
- [ ] Test-ы проходят на bash 5.2 и на Windows (Git Bash) в CI.
- [ ] Страницы `docs/features`, `harness/bin/TICKETS.md` говорят то же, что код. CI PR-а зелёный.
  - evidence: review pass · PR #3454 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `harness/hooks/guard.mjs`, `gate-resolve.mjs`, `gate.mjs`, `harness/bin/ticket`
- test-ы scan-а и пробные исправления: `scans/harness/`, `fixes.diff`

## Итог

1. **Guard.** `git checkout` и `git switch` с `-f`, `--force`, `--discard-changes` получают отказ, также в склейке (`-qf`). Имя branch-а с `-f`, `-b fix/x`,
   `-bfix/x`, `--force-create` и имя файла после `--` отказа не дают. `git checkout -f -- <файл>` тоже получает отказ: ticket называет `-f` без исключений,
   а без `-f` та же команда проходит.
2. **`ticket claim`.** `Branch:` пишется в ту строку, которую читает `branchOf`: последнюю вне code block. `Repo:` пишется только в header. Для этого же
   поправлен `harness/bin/epic-status`: он брал последнюю строку `Repo:` всего файла и показал бы текст раздела вместо только что записанного репозитория.
3. **Список пакетов.** Читаются список без отступа, комментарии, список в скобках на одной и нескольких строках, `./apps/*/`. Исключения с `!` применяются,
   раньше они пропускались. Запись, которую gate не читает (`packages/**`, `{a,b}/*`, YAML alias), даёт «not verified», код 3; запись названа в выводе и в
   `reason` verdict-а.
4. **Cache.** Fingerprint пакета учитывает незакоммиченные правки и новые файлы вне всех пакетов. `*.md` и `.scratch/` вне пакетов не учитываются.

**Стало иначе для проектов.** Репозиторий с записью вида `packages/**` раньше получал green по остальным пакетам, теперь получает «not verified», пока запись
не станет простой.

**Изменённые прежние test-ы.** Два случая в `gate-verdict.test.sh` закрепляли старое поведение cache: правка вне пакета оставляла пакет в cache. Они переписаны
по пункту 4, добавлен случай с документом. Test про правку зависимого пакета в `gate-scope.test.sh` проходил и при ответе из cache; теперь не проходит.

**Осталось.** Правка другого пакета, от которого пакет не объявил зависимость, cache не сбрасывает, как и раньше. На bash 5.2 и на Windows test-ы локально не
запускались, это проверит CI.
