# 253 — "Always allow" в Session помнит операцию, а не весь инструмент

Type: task
Status: claimed 2026-12-20T15:33Z
Branch: worfy-polish/253
Blocked by: —
Source: решение владельца 2026-12-20 в обсуждении RFC #3180
(https://github.com/IDSAD-XL/worfy/issues/3180#issuecomment-7889411759).

Кто: агент. Глубина review — `medium`.

## Что происходит

- Gate permission-ов Session (`src/main/agent/permissions.ts`) хранит `remembered: Map<subject, optionId>`: ответ
  `allow_always` пропускает без вопроса каждый следующий request того же subject до конца Session.
- Driver Claude (`src/main/vendors/claude/session.ts`, `claudeCanUseTool`) отдаёт gate-у `subject: toolName`, а комментарий
  у `CLAUDE_PERMISSION_OPTIONS` называет это решением ticket 21: «every later call of the same tool until the Session ends».
- Поэтому одно "Always allow" на `npm test` пропускает потом любой Bash этой Session — `rm -rf build`, `git push`, что
  угодно. Так же для Edit/Write: одно "Always allow" на один файл открывает запись в любой файл.
- По умолчанию режим — Bypass permissions, вопросов нет; дыра есть в Accept edits, Ask before tools и Plan only.
- Codex идёт через тот же gate, но его subject уже узкий: команда или список файлов (`src/main/vendors/codex/approvals.ts`),
  а approval без имени вообще не предлагает "Accept for this Session". Его не трогаем.

## Что делаем

1. Driver Claude даёт gate-у ключ того, что запоминается (`remember` в `PermissionAsk`; в событие `permission_request`
   он не попадает, `subject` карточки остаётся именем инструмента):
   - shell — Bash и PowerShell: инструмент и точная строка команды (`command`);
   - файлы — Edit, MultiEdit, Write: инструмент и `file_path`; NotebookEdit: инструмент и `notebook_path`;
   - WebFetch: инструмент и host из `url` (страницы одного host-а — одна операция для пользователя; полный URL с query
     почти никогда не повторяется, и "Always allow" стал бы бесполезным; невалидный `url` — сама строка);
   - остальные инструменты (MCP, WebSearch, Task, Glob, Grep, Read и прочие): имя инструмента, как раньше — у их input нет
     одной стабильной цели (WebSearch — свободный запрос, MCP — произвольная схема), а ключ по всему input-у сделал бы
     ответ одноразовым;
   - shell или файловый инструмент без строки цели в input: "Always allow" не предлагается вовсе (как у Codex для
     approval без имени), чтобы ключ без цели не покрыл другие вызовы.
2. Подпись кнопки говорит, что запоминается: "Always allow this command", "Always allow edits of this file",
   "Always allow this host", для прочих — "Always allow this tool". Id опции прежний (`always_allow`). Tooltip кнопки
   больше не называет инструмент («Allow Bash until this Session ends» стало бы неправдой): "Until this Session ends".
   Новой поверхности UI нет.
3. Gate помнит ключ и закрывает открытые requests того же ключа; requests того же инструмента с другим ключом ждут.
4. Не меняется: путь `productWrite` (Product Session, «Always allow in <folder>») и parked/unattended path — они уже не
   читают и не пополняют список gate-а; Codex.
5. Страница `docs/features/sessions.md` — раздел Permissions.

Вне ticket-а (follow-up): отозвать запомненное "Always allow" во время Session нельзя — у `PermissionGate.alwaysAllowed()`
нет вызывающего кода и нет UI.

## Готово, когда

- [ ] Test: после "Always allow" на `npm test` request `rm -rf build` снова спрашивает, а второй `npm test` проходит без
  вопроса.
- [ ] Test: то же для двух путей Edit/Write: "Always allow" на один файл не пропускает запись в другой.
- [ ] Test: WebFetch — тот же host проходит, другой host спрашивает; инструмент без цели (MCP) помнится по имени.
- [ ] Test: открытые параллельные requests того же ключа закрываются ответом "Always allow", request того же инструмента
  с другой командой остаётся открытым.
- [ ] Test: подпись кнопки по виду инструмента; shell без `command` — без "Always allow".
- [ ] Mutant: ключ снова = имя инструмента — test-ы выше красные.
- [ ] Contract test-ы `test/contract/permissions.test.ts` проверяют новое поведение на fake agent: вторая команда того же
  Bash спрашивает.
- [ ] `docs/features/sessions.md` описывает, что помнит "Always allow".
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `node scripts/check-personal.mjs` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Test-ы

- `test/unit/claude-permission-options.test.ts` — ключ, подписи, параллельные requests.
- `test/contract/permissions.test.ts` — "Always allow" через `agent.*` IPC на fake agent.
- `test/unit/permission-card.test.tsx` — tooltip кнопки.
- `test/e2e/permissions.spec.ts` — сценарий "Always allow" (CI, macOS).

## Где в коде

- `src/main/vendors/claude/session.ts` — ключ и подпись "Always allow" по инструменту
- `src/main/vendors/session.ts` — `PermissionAsk.remember`
- `src/main/agent/permissions.ts` — gate помнит ключ
- `src/main/agent/session.ts` — комментарий о gate-е Session
- `src/renderer/session/PermissionCard.tsx` — tooltip кнопки
- `src/shared/agent/events.ts` — комментарии о subject
- `docs/features/sessions.md` — раздел Permissions
- `test/unit/claude-permission-options.test.ts`, `test/contract/permissions.test.ts`, `test/unit/permission-card.test.tsx`,
  `test/e2e/permissions.spec.ts`

## Итог

Заполняется при закрытии.
