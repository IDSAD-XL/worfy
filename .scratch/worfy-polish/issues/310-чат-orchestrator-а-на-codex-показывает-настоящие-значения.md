# 310 — Чат Orchestrator-а на Codex показывает настоящие значения вместо placeholder-ов

Type: task
Status: done 2026-12-23T05:39Z
PR: #3318
Branch: worfy-polish/310
Blocked by: 309
Source: чтение Masking на main `8bd2248ac` агентом Orchestrator-а, 2026-12-23; test, который это показывает, красный

Кто: агент. Глубина review — `low`.

## Что происходит

Project с Default vendor «Codex», Orchestrator-у отправлен секрет: в чате стоит `‹API_KEY_1›` вместо значения. На Claude Code
значение видно. `SessionView.tsx` для Orchestrator-а берёт Vendor `null`, и `maskedVendor` становится `claude`: таблица
ищется не под тем ключом.

## Готово, когда

- [ ] Test: Orchestrator на Codex, чат показывает значение; запрошена таблица `codex`. Красный до правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-session-views.test.tsx test/unit/session-fork.test.tsx --repeats 9` exit 0 · mac - · 5bb2b5a4484a3592185533880629d5ad8228ffda
- [ ] Orchestrator на Claude Code и подпись «orch» — как сейчас.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-session-views.test.tsx test/unit/session-fork.test.tsx --repeats 9` exit 0 · mac - · 5bb2b5a4484a3592185533880629d5ad8228ffda
- [ ] Проверено, что других мест, где Vendor Orchestrator-а считается `claude`, в `src/renderer/session/` нет; найденные названы в «Итоге».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-session-views.test.tsx test/unit/session-fork.test.tsx --repeats 9` exit 0 · mac - · 5bb2b5a4484a3592185533880629d5ad8228ffda
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3312 · - - · 7d33bc17c8a06006a8f8edc7f2920287b2b67f70

## Где в коде

- `src/renderer/session/SessionView.tsx` — `savedVendor`, `vendor`, `maskedVendor`

## Итог

Чат Orchestrator-а на Codex показывает настоящие значения: таблица спрашивается у `codex`. Подпись «orch» и всё поведение на
Claude Code прежние.

Причина одна: `SessionView.tsx` держал Vendor Orchestrator-а как `null`, а дальше `null` читался как `claude`. Теперь Vendor
берётся так же, как у любой Session: из view, иначе из данных Node. Подпись «orch» от него больше не зависит.

Другие места в `src/renderer/session/`, где Vendor Orchestrator-а считался `claude`, — все в том же файле, все исправлены той же правкой:

- **«Fork from here»** стоял под сообщениями Orchestrator-а на Codex. Fork worfy делает только у Session на Claude Code, у Session Node на Codex кнопки нет.
- **Sequence** подписывался на ход как на ход Claude Code (`claudeHome.watchAgentTurn`), а ход Codex спрашивают один раз.
- **Effort** в шапке не показывал уровень модели по умолчанию.
- **Строка Week** (`SessionShare`), пока view Orchestrator-а ещё не пришёл.

В остальных файлах папки (`cache-lines.ts`, `composer/McpServers.tsx`, `ExternalSessionPanel.tsx`, `rail/VendorRail.tsx`) Vendor
берётся из view, данных Node или истории.

**Смена Vendor-а.** Пока Orchestrator стартует на новом Vendor-е, чат показывает прежний разговор: его id ещё назван в Node.
Таблица, Sequence и Fork идут по Vendor-у этого разговора (`conversationVendor`), иначе при переходе с Claude Code на Codex
значения на время старта закрылись бы.

gate fast не запускался: полный run делает CI. Настоящий Codex и собранное приложение не проверялись.
