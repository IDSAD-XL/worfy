# 357 — Fix общих MCP-входов Codex не ломает config.toml, который symlink или начинается с BOM

Type: task
Status: claimed 2026-12-23T23:54Z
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

- [ ] Test: `config.toml` — symlink: после Fix он symlink, ключ стоит в файле, на который он указывает, права прежние.
- [ ] Test: файл с BOM: BOM первый и один, ключ на верхнем уровне, остальные строки прежние; повторный Fix ничего не меняет.
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/vendors/account-folders.ts`
