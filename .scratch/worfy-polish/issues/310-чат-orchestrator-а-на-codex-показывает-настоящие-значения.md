# 310 — Чат Orchestrator-а на Codex показывает настоящие значения вместо placeholder-ов

Type: task
Status: claimed 2026-12-23T04:40Z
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
- [ ] Orchestrator на Claude Code и подпись «orch» — как сейчас.
- [ ] Проверено, что других мест, где Vendor Orchestrator-а считается `claude`, в `src/renderer/session/` нет; найденные названы в «Итоге».
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/SessionView.tsx` — `savedVendor`, `vendor`, `maskedVendor`
