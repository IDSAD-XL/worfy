# 284 — Карточка разрешения Codex называет host и показывает пути без скрытых символов

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/282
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts --repeats 9` exit 0 · mac - · b23eaabfc99f4f9de5fd9b258176084f7d4ef379
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts --repeats 9` exit 0 · mac - · 1b8d90b0bd33efd14f276e3b6f89f4aaffb313f9
- [ ] Test: имя файла с переводом строки и с U+202E показано одной строкой, скрытые символы видны как `\uXXXX`; то же
      для пути, куда переносят.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts --repeats 9` exit 0 · mac - · b23eaabfc99f4f9de5fd9b258176084f7d4ef379
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts --repeats 9` exit 0 · mac - · 1b8d90b0bd33efd14f276e3b6f89f4aaffb313f9
- [ ] Test: уведомление о переносе файла называет новый путь, хотя бы его конец.
  - evidence: review pass · PR #3272 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad
- [ ] Test: результат переноса в transcript называет оба пути.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx test/unit/codex-items.test.ts --repeats 9` exit 0 · mac - · b23eaabfc99f4f9de5fd9b258176084f7d4ef379
- [ ] Test: перенос файла в папку Card обновляет Card так же, как запись в неё.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/codex-session-mcp.test.ts --repeats 9` exit 0 · mac - · b23eaabfc99f4f9de5fd9b258176084f7d4ef379
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3272 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `src/renderer/session/PermissionCard.tsx` — `permissionInputText`, `filesOf`, `visible`
- `src/main/vendors/codex/approvals.ts` — `approvalAsk`
- `src/main/notify.ts` — `permission_request`
- `src/main/vendors/codex/items.ts`, `src/main/vendors/codex/mcp.ts` — `writtenPaths`

## Итог

- Запрос сети Codex: `approvalAsk` кладёт в `input` поле `network` (`host`, `protocol`), карточка пишет
  `Network access to <host> (<protocol>)` — с командой и без неё. Ключ «Accept for this Session» не менялся.
- Скрытые символы показывает одна функция, `src/shared/visible.ts`: `visible` — для имени в одну строку, `visibleLines` —
  для команды и JSON, где табуляция и перевод строки остаются. Её применяют карточка (файлы, оба пути переноса, папка,
  host, заголовок, команда, JSON, кнопка «Always allow in <folder>») и результат правки в transcript.
- Список файлов карточка рисует только для `fileChange`; удаляемые файлы названы ещё раз строкой `Deletes: …`. Описание
  запроса, оставленного владельцу, host не повторяет: его называет карточка.
- Результат переноса в transcript — `update <откуда> → <куда>` (`src/main/vendors/codex/items.ts`, `changeLine`).
- Перенос файла в папку Card записывает Session последним редактором Card, как запись в неё
  (`src/main/vendors/codex/mcp.ts`, `writtenPaths`).
- Пункт 3, уведомление о переносе (`src/main/notify.ts`), здесь не делали: те же строки правит PR #3263
  (worfy-polish/272), пункт закрывает он. При открытии этого PR в ветке #3263 правки ещё не было, поэтому пункт открыт.
- Test переноса в папку Card даёт события сам, без fake app-server: ни в одной записи закреплённого Codex переноса нет, и
  `test/contract/codex-compat.test.ts` не пропускает в fake форму, которой нет в записях.
- gate fast не запускался: полный набор test-ов гоняет CI.
