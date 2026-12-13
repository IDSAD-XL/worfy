# 09 — Account папки Claude Code снимается вместе с записью и есть у живых Sessions

Type: task
Status: done 2026-12-13T08:51Z
PR: #3027
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки M6 и M7

Кто: агент. Глубина review — `low`.

## Что происходит

На коммите `76a5016f1` registry Sessions Claude Code (`ClaudeHomeRegistry`, `src/main/claude-home/registry.ts:1247`)
читает несколько папок Claude Code — по одной на Vendor account — и помечает Sessions каждой папки id её account-а:

- `:1264` — `each` читает список папок; `:1274` — у папки без account-а (`account: null`) пометка снимается, у
  остальных ставится (`:1275`).
- `:1281` — `withAccount` добавляет `account` к Sessions папки.
- `:1333` — `live` (живые Sessions Project-а во всех папках) и `:1338` — `liveAll` прогоняют Sessions через
  `withAccount`.

Два выживших mutant-а, test-ы остаются зелёными. Test папок account-ов
(`test/contract/vendor-account-homes.test.ts:146`) проверяет `sessions()` (`:1310`), который зовёт `withAccount` сам, а
не через `live()`, и не меняет account папки между чтениями.

- M6 — убрано снятие пометки (`:1274`): папка, которую отвязали от account-а, продолжает помечать свои Sessions старым
  account-ом, и человек видит на Canvas account, которого у папки больше нет.
- M7 — `live()` без `withAccount` (`:1334`): живые Sessions второго account-а приходят без `account` и выглядят как
  Sessions первого.

## Что делаем

Добавить test-ы в `test/contract/vendor-account-homes.test.ts`, рядом с test-ом списка Sessions двух папок (`:146`):

1. `ClaudeHomeRegistry` с `homes`, которая сначала отдаёт папку с account-ом `a1`, потом ту же папку с `account: null`:
   после второго чтения у Sessions этой папки нет `account`.
2. Две папки, живая Session во второй (папке account-а): `registry.live(...)` отдаёт её с `account` этой папки.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новые test-ы в `test/contract/vendor-account-homes.test.ts` убивают каждый свой mutant: «не снимать пометку при
      `account: null`» (`src/main/claude-home/registry.ts:1274`) и «`live()` без `withAccount`» (`:1334`).
      Исполнитель ставит каждый mutant отдельно в своём worktree, запускает файл
      (`node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts`), снимает mutant (`git checkout`) и
      записывает exit code каждого из двух прогонов с mutant-ом и прогона без mutant-а как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts` with mutant M6 (registry.ts:1274 no delete on account null) exit 1, with mutant M7 (live() without withAccount) exit 1, without mutants exit 0 · mac - · 94ef42a4c02f1bb8d2a20f24e9f120dcc6ab1cfd
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/vendor-account-homes.test.ts` exit 0 (9 passed, existing 7 unchanged) · mac - · 94ef42a4c02f1bb8d2a20f24e9f120dcc6ab1cfd
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/vendor-account-homes.test.ts` — критерии 1 и 2 (extend: рядом с `:146` на `76a5016f1`, `:153` на `68eb751d1`)

## Где в коде

- `src/main/claude-home/registry.ts` — `ClaudeHomeRegistry` (`:1247`), `each` (`:1264`), снятие и пометка account-а (`:1274`, `:1275`), `withAccount` (`:1281`), `live` (`:1333`), `liveAll` (`:1338`).
- `test/contract/vendor-account-homes.test.ts` — test списка Sessions двух папок (`:146` на `76a5016f1`).

## Итог

- Новый test «a folder the list no longer ties to an account stops marking its Sessions with the old one»
  (`test/contract/vendor-account-homes.test.ts:172`): один `ClaudeHomeRegistry` читает список дважды — сначала папка
  второго account-а с `account: 'a1'`, потом та же папка с `account: null`. После второго чтения ни живая Session, ни
  история этой папки не несут `account`, ни через `sessions()`, ни через `live()`.
- Новый test «live() gives the live Session of the account folder with that account's id» (`:187`): две папки списка
  Machine, живая Session во второй; `registry.live(...)` отдаёт её с id account-а этой папки.
- Код верен и сейчас: правки в `src/main/claude-home/registry.ts` нет. Существующие test-ы файла не тронуты.
- Mutant-ы в своём worktree, каждый отдельно и снят `git checkout`: M6 (снятие пометки при `account: null` убрано,
  `:1274`) — exit 1, красный первый новый test; M7 (`live()` без `withAccount`, `:1334`) — exit 1, красный второй
  новый test. Без mutant-ов — exit 0, 9 test-ов.
