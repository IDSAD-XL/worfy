# 284 — Карточка разрешения Codex называет host и показывает пути без скрытых символов

Type: task
Status: open
Blocked by: 266
Source: review PR #3245 (worfy-polish/256) и PR #3249 (worfy-polish/266), находки вне diff-ов, 2026-12-22

Кто: агент. Глубина review — `medium`.

Первая версия этого ticket-а просила ключ `remember` из папки, вида запроса и host-а. Это уже сделано в
audit-2026-12-21/03 (PR #3222), test-ы и `docs/features/vendors.md` есть. Осталось то, что видит человек.

## Что происходит

- Запрос сети Codex (`networkApprovalContext`) показан командой и папкой; host и протокол не названы. Без команды host
  виден только внутри идентификатора запроса.
- `PermissionCard.tsx`, список файлов: `path` и `move_path` выводятся как есть. Перевод строки в имени рисует лишнюю
  строку-«файл», символ направления текста (U+202E) переставляет буквы. Для предложений Profile-а рядом есть `visible()`.
- `src/main/notify.ts:357`: уведомление обрезает запрос; при длинном `path` новый путь в него не попадает.
- `src/main/vendors/codex/items.ts:197`: результат правки в transcript не называет, куда перенесён файл.
- `src/main/vendors/codex/mcp.ts:405` (`writtenPaths`): перенос файла в папку Card не считается записью в неё, потому что
  читается только `path`.

## Готово, когда

- [ ] Test: карточка запроса сети называет host и протокол, с командой и без неё.
- [ ] Test: имя файла с переводом строки и с U+202E показано одной строкой, скрытые символы видны как `\uXXXX`; то же
      для пути, куда переносят.
- [ ] Test: уведомление о переносе файла называет новый путь, хотя бы его конец.
- [ ] Test: результат переноса в transcript называет оба пути.
- [ ] Test: перенос файла в папку Card обновляет Card так же, как запись в неё.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/PermissionCard.tsx` — `permissionInputText`, `filesOf`, `visible`
- `src/main/vendors/codex/approvals.ts` — `approvalAsk`
- `src/main/notify.ts` — `permission_request`
- `src/main/vendors/codex/items.ts`, `src/main/vendors/codex/mcp.ts` — `writtenPaths`
