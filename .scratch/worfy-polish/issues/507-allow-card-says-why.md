# 507 — Карточка Allow говорит, почему Claude Code спрашивает

Type: task
Status: claimed 2026-12-27T09:15Z
Branch: worfy-polish/507
Blocked by: None — can start immediately
Source: жалоба тестера 2026-12-26 на частые карточки Allow; решение владельца 2026-12-27 («да»)

Кто: агент. Глубина review — `medium`.

## Что делаем

Claude Code передаёт в запрос разрешения причину (`decisionReason` в `canUseTool`), а карточка Allow в обычной Session её не показывает: человек не видит, почему команда не прошла сама. Карточка показывает причину одной строкой.

- Сырая причина переведена в понятные слова; незнакомая показана как есть, через `visible()`.
- На экране Linked machine текст причины маскируется, как и остальной запрос.
- Session на Codex: показать `reason` запроса, если он есть. Причины нет — строки нет.

## Готово, когда

- [x] Test-ы: известная причина, незнакомая, с невидимыми символами, без причины; Codex; маскирование для Linked machine.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <5 changed test files>` exit 0 · mac - · 85588e4a6aa4562abbcd7b442c4883fccc60f222
- [ ] Screenshot-ы карточки, светлая и тёмная тема, короткая и длинная причина, просмотрены до VERIFIED.
- [x] Прежние test-ы тронутых модулей зелёные; страница `docs/features/` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <48 test files of the touched modules>` exit 0 · mac - · 85588e4a6aa4562abbcd7b442c4883fccc60f222
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/PermissionCard.tsx`, `src/main/agent/permissions.ts`, `src/main/vendors/codex/approvals.ts`, `src/shared/agent/events.ts`

## Итог

На карточке под командой и другими строками стоит «Why it asks: <причина>». Claude Code даёт причину не всегда; без неё строки нет.

| Claude Code | Карточка |
| --- | --- |
| `This command requires approval` | No permission rule allows this command |
| `Path is outside allowed working directories` | The path is outside the folders this Session works in |
| `This shell -c script runs rm and could not be checked` | The script in this command deletes files with rm, and Claude Code could not check which ones |
| `Dangerous rm operation on statically-unresolvable target: <цель>` (и `rmdir`) | Claude Code cannot tell before the command runs what its rm would delete: <цель> |

- **Откуда строки.** Первая есть в test-сценариях и в тексте пакета, третью и четвёртую Claude Code прислал в настоящих Run-ах (`worfy-auto-approve/spec.md`). Вторая найдена только в тексте установленного пакета (SDK 0.3.354): что она приходит именно причиной, запуском не проверено.
- **Любая другая причина,** в том числе от hook-а, показана как есть: в одну строку, невидимые символы как `\uXXXX`, после 300 символов «…», целиком в tooltip.
- **Codex.** Причина уже стояла под заголовком карточки, второй раз она не показывается. Новое: её невидимые символы видны.
- **Linked machine.** Причина маскируется вместе с запросом, для этого понадобились только test-ы.
- Модель в Session без человека читает прежнюю сырую причину.

Не сделано и не проверено:

- Карточка запроса, отложенного Auto-approval для владельца (park), причину Claude Code не показывает: на ней правило и пути, а её файл `src/main/agent/auto-approve/park.ts` не входит в этот ticket.
- Настоящие Claude Code и Codex не запускались. SDK предупреждает, что в причине могут быть коды цвета терминала; они будут видны как `\u001B[…`.
- Screenshot-ы сняты в headless Chromium с CSS приложения, не в окне Electron.

Файлов не было в «Где в коде»: `src/main/vendors/claude/ask-reason.ts` (новый), `src/main/vendors/claude/session.ts`.
