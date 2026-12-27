# 507 — Карточка Allow говорит, почему Claude Code спрашивает

Type: task
Status: done 2026-12-27T14:11Z
PR: #3531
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t "ask|reason" <4 test files changed after the review>` exit 0 · mac - · d405ced6ed603bb40054585f0d770254a443467f
  - evidence: review pass · PR #3526 · - - · 9914561f2d3ca62ccf59fdf3826572b94b306505
- [ ] Screenshot-ы карточки, светлая и тёмная тема, короткая и длинная причина, просмотрены до VERIFIED.
  - evidence: review pass · PR #3526 · - - · 9914561f2d3ca62ccf59fdf3826572b94b306505
- [x] Прежние test-ы тронутых модулей зелёные; страница `docs/features/` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <48 test files of the touched modules>` exit 0 · mac - · 85588e4a6aa4562abbcd7b442c4883fccc60f222
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <48 test files of the touched modules>` exit 0 · mac - · d405ced6ed603bb40054585f0d770254a443467f
  - evidence: review pass · PR #3526 · - - · 9914561f2d3ca62ccf59fdf3826572b94b306505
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
- **Любая другая причина,** в том числе от hook-а, показана без перевода и без кодов цвета терминала: в одну строку, невидимые символы как `\uXXXX`, после 300 видимых символов «…», в tooltip-е до 2000.
- **Codex.** Причина уже стояла под заголовком карточки, второй раз она не показывается. Новое: невидимые символы в ней, как и в любом описании над командой, карточка пишет как `\uXXXX`.
- **Linked machine.** Причина маскируется вместе с запросом, для этого понадобились только test-ы.
- Модель в Session без человека читает прежнюю сырую причину.

Не сделано и не проверено:

- Карточка запроса, отложенного Auto-approval для владельца (park), причину Claude Code не показывает: на ней правило и пути, а её файл `src/main/agent/auto-approve/park.ts` не входит в этот ticket.
- Настоящие Claude Code и Codex не запускались.
- Screenshot-ы сняты в headless Chromium с CSS приложения, не в окне Electron.
- Вопрос Codex о вызове MCP tool (`mcpToolAsk`) по-прежнему заменяет невидимые символы до Masking: так было и до этого PR. Слово сразу после такого символа, скорее всего, тоже не маскируется; запуском не проверено. Нужен отдельный ticket.

Review: high и medium нет, три low исправлены, на каждый есть красный mutant.

1. **Причина Codex до Masking.** Замена невидимых символов в main склеивала `\u200B` со словом, и слово уходило на Linked machine открытым. Событие несёт исходный текст, символы заменяет карточка. Карточка из park и Needs you рисуются ею же, Journal снова получает исходный текст, как до PR. Mutant-ы: замена в main; карточка не заменяет.
2. **Коды терминала в причине Claude Code.** Убираются до перевода и до события; из одних кодов причины не выходит. Модель читает сырую причину. Mutant: коды остаются (красные и перевод, и Linked machine).
3. **Предел длины.** Считается после замены, `\uXXXX` не режется, у tooltip-а предел 2000. Mutant-ы: счёт до замены; tooltip без предела.

Файлов не было в «Где в коде»: `src/main/vendors/claude/ask-reason.ts` (новый), `src/main/vendors/claude/session.ts`.
