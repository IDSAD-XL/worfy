# 423 — Ручная привязка Orchestrator-а к Ticket переживает /clear, а меню снимает привязку той беседы, что на Node сейчас

Type: task
Status: done 2026-12-25T02:30Z
PR: #3431
Blocked by: 422
Source: отчёт агента и review тикета 422, 2026-12-25; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

1. После 422 ручной Binding Session Node переживает `/clear`. У Orchestrator-а нет: `src/main/agent/orchestrator.ts` (`apply`, `init`) пишет в Node новый id, а Binding остаётся под старым.
2. `src/renderer/canvas/overlays/BindingDrop.tsx`: меню запоминает id беседы, когда открывается. Кончился `/clear`, пока меню открыто, — «Remove binding» снимает Binding прежней беседы, а Node остаётся привязан.

## Решение (Orchestrator, 2026-12-25; владелец может изменить)

- `/clear` у Orchestrator-а: ручной Binding переносится, как в 422 (`carryManual`); launch не переносится.
- «New Orchestrator Session», новая Session Wave-а Autopilot-а и смена Vendor-а или аккаунта Project-а: не переносится. Это новая Session, которую начали заново, а не продолжение той же.

## Что делаем

- Пункт 1 тем же `carryManual`, до записи нового id в Node; отказ записи — строка в log-е без Ticket-а, Session работает дальше.
- Пункт 2: id берётся из Node в момент клика.
- Различить `/clear` и новую Session по тому, что код уже знает (`run.fresh`, `entry.vendor`, событие `renamed` с `newConversation`), без нового флага, если это возможно.

## Готово, когда

- [x] Test-ы, красные без исправления: `/clear`, дважды подряд, после Remove binding, New Orchestrator Session, новая Session Wave-а, смена Vendor-а, перезапуск worfy; меню, открытое до конца `/clear`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 2 new or changed test files exit 0; without the fix 8 of their tests red, exit 1; the cases of a Session started anew are held by 2 mutants · mac - · 73a371b15eea5fe6fe4c61e0e96b76d0f0e4ec3f
- [x] Прежние test-ы Orchestrator-а, Bindings и меню зелёные, mutant-ы красные. `docs/features/workflow.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 148 test files that load the changed modules exit 0; 9 mutants red; `pnpm lint` exit 0, the page read against the code · mac - · 73a371b15eea5fe6fe4c61e0e96b76d0f0e4ec3f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3428 · - - · 6ce7e47341a97bb638f1247312e54ac61168c605

## Где в коде

- `src/main/agent/orchestrator.ts` — `apply`
- `src/main/agent/app-orchestrators.ts` — подключение
- `src/renderer/canvas/overlays/BindingDrop.tsx`

## Итог

- **Подтверждено red test-ом** на базе: после `/clear` Orchestrator Node не привязан; «Remove binding» из меню, открытого до конца `/clear`, снимал Binding прежней беседы.
- **Перенос.** Когда Session Orchestrator-а сообщает другой id беседы, `apply` (`src/main/agent/orchestrator.ts`) до записи id в Node зовёт тот же `carryManual`, что и Session Node. Launch и Binding-и Subagent-ов остаются у прежней беседы.
- **Новая Session не привязана:** «New Orchestrator Session», следующая Wave Autopilot-а, другой Vendor или аккаунт Project-а. Нового флага нет. У первой, и у другого Vendor-а или аккаунта, сохранённый id уже забыт (`entry.savedSessionId` — `null`); Wave отличает прежний `run.fresh`. Событие `renamed` не понадобилось.
- **Меню.** «Remove binding» берёт беседу из Node в момент клика (`src/renderer/canvas/overlays/BindingDrop.tsx`). Node, который к клику не показывает беседы, не теряет ничего. Если Node уже ушёл с Canvas (закончился Subagent), снимается Binding, для которого меню открыли, как раньше.
- **Отказ записи** не мешает Session: предупреждение в log-е называет Node и ошибку записи, но не Ticket и не Epic.

Что стоит знать:

- Test-ы «новая Session не привязана» зелёные и без исправления: раньше не переносилось ничего. Их держат mutant-ы «новая Session тоже переносит» и «первый init следующей Wave переносит».
- Беседа, которую Claude Code не может продолжить (transcript удалён), тоже заменяется новой Session, и Binding не переносится. В решении этот случай не назван; поведение прежнее.
- Vendor и аккаунт сменяются в test-е настройками Project-а; за обоих Vendor-ов отвечает fake agent Claude Code.

Проверено: 148 test-файлов, которые грузят изменённые модули, новые test-ы с `--repeats 9`, `pnpm typecheck`, `pnpm lint` — exit 0; 9 mutant-ов, все красные. gate fast красный (exit 2) на двух test-ах вне этой правки: `harness/bin/tests/plugin-neutral.test.sh` красный и отдельно, из-за номера ticket-а в комментарии `harness/hooks/tests/rules-hooks.test.sh:1645`, который пришёл с базой (371); `test/unit/e2e-no-spawn-on-load.test.ts` не уложился в 60 s под нагрузкой, отдельно exit 0.

Не проверено: настоящие Claude Code и Codex, e2e, Windows, окно приложения.
