# 450 — Harness: `land --docs-add` не теряет правку, gate видит пакет без `name`, `settings.json` остаётся ссылкой

Type: task
Status: done 2026-12-25T18:07Z
PR: #3469
Blocked by: 433
Source: глубокий review Harness (Opus, Fable; пункт 1 нашли обе), 2026-12-25; показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `high`: `land` и gate.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. `land --docs-add` читает файл до ожидания main-branch lock (`harness/bin/land:2160-2172`), а после него кладёт старые байты в очередь и сбрасывает файл к HEAD (`:2187-2199`). Правка, сделанная за время ожидания, пропадает, exit 0. Байты и base читать под lock-ом и там же сбрасывать; прямо перед сбросом сверить, при расхождении файл не трогать и отказать с понятной причиной.
2. Gate пропускает workspace package без поля `name` (`harness/hooks/gate-resolve.mjs:227`) и отвечает green, хотя его test падает. Такой пакет запускается и назван путём папки; нечитаемый `package.json` даёт «not verified». Запуск script-ов не должен выбирать пакет по имени, которого нет.
3. «Limits from terminal» заменяет `settings.json`, который symlink, обычным файлом (`src/main/harness/migrate/apply.ts:111-115`, `:660-666`). Писать в файл, на который ведёт ссылка, как `writtenFile` в `src/main/vendors/account-folders.ts` (ticket 357); ссылка в никуда — отказ.
4. `land` пишет `merged`, когда `gh pr merge` лишь поставил PR в merge queue GitHub (`harness/bin/land:1226-1278`, `:1980`, `:2014`): Ticket закрыт, кода в main нет. После exit 0 требовать `state === "MERGED"`, перечитав несколько раз; иначе ждать, как ждут CI.
5. `diff.external` или textconv у человека делает оба diff-а пустыми и равными, и `land` переносит отметку `review` на непроверенный head (`harness/bin/land:514-549`). Добавить `--no-ext-diff --no-textconv --no-color`; пустой diff отметку не переносит.

Комментарии в `harness/` (и в test-ах) не называют ticket-ов worfy и путей его исходников.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; test не даёт gh и git дойти до github.com.
  - evidence: test-run pass · `bash harness/{hooks,bin}/tests/*.test.sh` on 40 files of land, gate, verify and guard exit 0, the 3 changed ones 9 times, 34 of 35 mutants red · mac - · 776509b38815c92317c9f94a38841dab1c4e57e5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/first-run-windows.test.ts --repeats 9` exit 0, 41 neighbouring vitest files exit 0 · mac - · 776509b38815c92317c9f94a38841dab1c4e57e5
  - evidence: test-run pass · `bash harness/{hooks,bin}/tests/*.test.sh` after the review on 40 files of land, gate, verify and guard exit 0, the 3 changed ones 9 times, `harness-scripts-{1..4}.test.ts` exit 0, 25 more mutants red · mac - · 860f6ee896ce1ea29415d2b69fd6e94e7b2e44f7
- [ ] Прежние test-ы land, gate, verify и First run зелёные на bash 5.2 и Windows в CI, mutant-ы красные. Страницы `docs/features` и `harness/bin/TICKETS.md` говорят то же, что код.
  - evidence: review pass · PR #3467 · - - · 9fb7b4fb095373007656e2fa89b794cbc9759a66
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3467 · - - · 9fb7b4fb095373007656e2fa89b794cbc9759a66

## Где в коде

- `harness/bin/land`, `harness/hooks/gate-resolve.mjs`, `gate.mjs`, `src/main/harness/migrate/apply.ts`

## Added by the orchestrator (2026-12-25)

- `harness/hooks/gh-token-env.mjs:102` writes «no gh login under it» for every exit code of gh that is not 0: gh missing, a timeout and a broken keychain read as a refused sign-in. Say it only for the words of gh itself («no oauth token found»), as ticket 436 (PR #3440, `accountAuth` in src/main/github/prs.ts) does in the app.
- Two tests ticket 433 left (PR #3454, both mutants survived, the code is right today): `harness/hooks/gate.mjs:1208`, a package that depends on a folder outside the repository (`../sib`) gets no cache key, or the gate would give a false green; `harness/hooks/gate-resolve.mjs:273`, a folder named `..odd` is inside the repository.

## Итог

Все пять пунктов и оба дополнения подтвердились красным test-ом на этой базе (`batch/verified-39` и PR #3454).

1. **`land --docs-add`.** Файл читается под main-branch lock-ом, base берётся из HEAD на тот же момент, сброс идёт под тем же lock-ом. Прямо перед сбросом
   байты сверяются. При расхождении: exit 1, правка вынута из очереди, ни один файл не тронут. Файл, названный дважды, ставится в очередь один раз.
2. **Gate.** Пакет без `name` запускается в своей папке и назван её путём. `package.json`, который не читается, даёт «not verified», код 3, имя файла в причине.
   Это касается корня и всех пакетов, не только изменённых. BOM в начале файла больше не мешает. Зависимость от пакета без имени видна по имени его папки
   и по пути в версии (`file:`, `link:`, `portal:`, `workspace:`), и для списка проверяемых пакетов, и для cache.
3. **«Limits from terminal».** Пишется файл, на который ведёт ссылка; ссылка в никуда получает отказ. Два аккаунта с одним файлом получают отказ до вопроса.
4. **Merge queue.** `land` ждёт `state` `MERGED`: четыре чтения с паузой 10 s, потом PR ждёт как CI. То же для documents PR.
5. **Отметка `review`.** Diff считается с `--no-ext-diff --no-textconv --no-color --ignore-submodules=none`. Последняя опция сверх ticket-а: `diff.ignoreSubmodules`
   прятал правку так же, test был красным. Пустой diff отметку не переносит, причина ожидания это говорит. Diff-ы сравниваются
   побайтово. Submodule, спрятанный через `.gitmodules`, больше не делает PR или commit «только документами».
6. **`gh-token-env.mjs`.** «no gh login under it» пишется только по словам самого gh. Для ненайденного gh и других сбоев текст и совет свои; совет начинается с `gh auth status`.
7. **Test-ы после 433.** Добавлены оба: зависимость вне репозитория не отвечает из cache, папка `..odd` считается внутренней. Код был верен.

**Стало иначе.** PR, который меняет только `.scratch/`, после нового push-а ждёт своего review: раньше отметка переносилась. Репозиторий с нечитаемым
`package.json` получает «not verified» вместо green.

**Второй круг.** Review вернул PR с одним замечанием med (пакеты, зависящие от пакета без имени) и девятью low; закрыты все десять. Сверх списка: тот же
пропуск submodule был в `documentsCommit` (commit в main), исправлен с test-ом.

**Осталось.** Форма переноса старого Harness-а по-прежнему заменяет ссылку `settings.json` файлом. Настоящая merge queue не проверялась. Bash 5.2 и Windows были green в CI на прежнем head-е, новый проверит CI.
