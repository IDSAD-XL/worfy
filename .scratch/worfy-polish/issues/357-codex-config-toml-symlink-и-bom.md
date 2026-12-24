# 357 — Fix общих MCP-входов Codex не ломает config.toml, который symlink или начинается с BOM

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/356
Blocked by: None — can start immediately
Source: чтение `src/main/vendors/account-folders.ts` на main `1c6ffd717`, 2026-12-24; красный test

Кто: агент. Глубина review — `low`.

## Что происходит

Fix строки «MCP sign-ins shared with other accounts» пишет ключ в `config.toml` папки Codex. `useCodexMcpFileStore`
(`src/main/vendors/account-folders.ts:86`) кладёт временный файл поверх имени: если `config.toml` — symlink в папку dotfiles, на его месте
остаётся обычный файл, и дальнейшие правки в dotfiles до Codex не доходят. `withCodexMcpFileStore` ставит строку перед BOM, и BOM
оказывается в середине файла, что для TOML ошибка. Пока до Fix не дойти: нужны два аккаунта Codex, а Add account ещё не сделан
(worfy-accounts/08). Исправить до него.

## Что делаем

- Запись идёт в файл, на который указывает symlink; сам symlink остаётся. Права файла сохраняются.
- BOM остаётся первым символом файла.

## Готово, когда

- [x] Test: `config.toml` — symlink: после Fix он symlink, ключ стоит в файле, на который он указывает, права прежние.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/first-run-checks.test.ts` exit 0 · mac - · b2fb776f1402bfb72fedb39cabb45a2863a689c8
- [x] Test: файл с BOM: BOM первый и один, ключ на верхнем уровне, остальные строки прежние; повторный Fix ничего не меняет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/first-run-checks.test.ts` exit 0 · mac - · b2fb776f1402bfb72fedb39cabb45a2863a689c8
- [x] Mutant-ы красные.
  - evidence: commit pass · Codex: the Fix of the shared MCP sign-ins keeps a linked config.toml and a BOM · - - · c8e913bbabcae7fd408564882cc2972fa07a1ffc
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3352 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/main/vendors/account-folders.ts`

## Итог

**Symlink.** Fix находит файл, на который указывает `config.toml`, и кладёт временный файл рядом с ним, а не рядом со ссылкой: ссылка остаётся.
Права берутся у прежнего файла, umask их не урезает; у обычного `config.toml` они тоже теперь сохраняются. Ссылка в никуда: Fix отказывает
с причиной и ничего не пишет. После ошибки записи временный файл удаляется.

**BOM.** Снимается перед правкой и ставится обратно первым символом, в том числе когда ключ с другим значением стоит в первой строке.

Test-ы: `test/contract/first-run-checks.test.ts`; test-ы со ссылкой на Windows пропускаются, если пользователю нельзя создать symlink. 4 mutant-а,
все красные. gate fast не запускался: полный run делает CI. Windows не проверялась.

**После review (раунд 1).** В файле с CRLF ключ с другим значением находится и заменяется, `\r` остаётся; добавленная строка получает окончание
строк файла. Удаление временного файла после неудачной записи держит test в `test/contract/vendor-account-folders.test.ts`. Ещё 4 mutant-а, все
красные.
