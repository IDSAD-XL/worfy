# 375 — Окно Session только для чтения верно говорит, где она запущена и работает ли

Type: task
Status: claimed 2026-12-24T01:40Z
Branch: worfy-polish/374
Blocked by: None — can start immediately
Source: проверка кода на дефекты, 2026-12-24 (scan install, находка 3)

Кто: агент. Глубина review — `low`.

## Что происходит

Command palette → «In transcripts»: разговор Orchestrator-а и Session Claude desktop подписаны «Read-only: started in terminal». Session worfy, продолженная в terminal,
показывает chip `busy` и строку «Not running — Resume to continue» (`src/renderer/session/ExternalSessionPanel.tsx:144`, `:172`).

## Что делаем

- Место запуска берётся тем же правилом, что в History (`historySource` в `HistoryPopover.tsx`), одно на оба места.
- Текущий разговор Orchestrator-а: Open, как у Session с Node. Прежний — как его показывает History.
- Живой процесс вне worfy: строка говорит, что Session работает в другом месте, и Resume не предлагается, пока он жив.

## Готово, когда

- [ ] Test: Orchestrator текущий и прежний, Claude desktop, terminal, Session worfy, живой процесс вне worfy.
- [ ] `docs/features/sessions.md` говорит то же. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/ExternalSessionPanel.tsx`, `src/renderer/session/HistoryPopover.tsx`
