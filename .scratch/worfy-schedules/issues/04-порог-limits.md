# 04: Порог Limits для scheduled run-ов — глобальный и свой у Schedule

Type: task
Status: done 2026-12-02T21:48Z
PR: #2536
Branch: worfy-schedules/04
Blocked by: 03
Source: [spec.md](../spec.md), «Ticket-ы», 04; «Решения по реализации» («Limits»); решения владельца Q14, Q18 (в)
grilling-а и Q2, Q6 spec-а; «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Проверка Limits перед автоматическим вызовом — `src/main/agent/limits-gate.ts` (`AUTOMATIC_SHARE_LIMIT = 0.8`, вид
  `automatic`). Порог один и не настраивается.
- Q18 (в): глобальный порог в Settings (5-часовое окно 80 %, недельный — по желанию, выключен) и необязательный свой у
  Schedule. Q2 spec-а: проверка только перед стартом.

## Что строить

- `src/main/schedules/limits.ts`: `mayStart(schedule)` → ok или `{ window, share, threshold }`. Порог — свой у Schedule,
  иначе глобальный. Окна по Vendor-у: Claude — 5 часов и 7 дней; Codex — primary и secondary. Доля на пороге или
  выше — нельзя. Нет данных — как `limits-gate` для `automatic`.
- Settings → Schedules: «5-hour window threshold» (по умолчанию 80 %), «Weekly threshold» (выключен по умолчанию,
  значение по включении). Поле в app settings (ADR-0005), канал `local`.
- Поле порога в схеме Schedule (Ticket 03) — «Global» или свои значения; UI поля — Ticket 08.
- Отдельного предела на одновременные run-ы нет (Q6 spec-а).

## Где в коде

- `src/main/schedules/limits.ts` (новый), `src/main/agent/limits-gate.ts` (только чтение)
- `src/shared/settings/` — поле настроек; `src/renderer/settings/` — раздел Schedules (имя файла — предложение)
- `test/unit/schedule-limits.test.ts` (новый)

## Test-ы

- Unit: глобальные 80 %; недельный выключен и включён; порог Schedule поверх глобального; окна Codex; нет данных; ровно
  на пороге — нельзя.
- Unit UI раздела Settings: значения по умолчанию.
- Сначала падающий test. Limits — fixture `limits.json` во временном `WORFY_DATA_DIR`.

## Готово, когда

- [ ] `mayStart` отвечает по глобальному порогу или по порогу Schedule для окон Claude и Codex.
  - evidence: test-run pass · `pnpm test test/unit/schedule-limits.test.ts` exit 0 · mac - · 1c2d67c3459e089b40d3b451851f409f6cfd61a1
  - evidence: review pass · PR #2536 · - - · addff8f60277f4cc9846198a2aea47c87d557899
- [ ] Settings → Schedules показывает оба порога: 80 % и выключенный недельный.
  - evidence: test-run pass · `pnpm test test/unit/settings-schedules.test.tsx test/contract/app-settings.test.ts` exit 0 · mac - · 1c2d67c3459e089b40d3b451851f409f6cfd61a1
  - evidence: review pass · PR #2536 · - - · addff8f60277f4cc9846198a2aea47c87d557899
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: gate pass · `gate fast` exit 0 · mac - · 1c2d67c3459e089b40d3b451851f409f6cfd61a1
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 1c2d67c3459e089b40d3b451851f409f6cfd61a1
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46973220347/job/143803023085 · ci - · addff8f60277f4cc9846198a2aea47c87d557899

## Итог

`src/main/schedules/limits.ts` — `mayStart(schedule)`: `{ ok: true }` или `{ ok: false, window, share, threshold }`; окно —
его название («5-hour», «7-day», у Codex «5h», «weekly»), доля и порог — в процентах. Глобальные пороги — поле
`scheduleLimits` в `app-settings.json`: `{ fiveHour, week }`, только выбранное; `scheduleThresholdsOf` дополняет его до
80 % и выключенной недели. Renderer получает поле через прежний `appSettings` (`local`). Settings → Workflow → Schedules —
`src/renderer/settings/SchedulesSection.tsx`. `mayStart` пока никто не зовёт: это Ticket-ы 05 и 06.

Вне «Где в коде», без чего поле не хранится и раздел не виден: `src/main/settings/store.ts` (чтение, слияние и сравнение
поля), `test/contract/app-settings.test.ts`, `test/unit/settings-dialog.test.tsx` (список разделов) и страница
`docs/features/app-shell.md` (таблицы раздела Settings). `src/main/agent/limits-gate.ts` не правился.

Решено по ходу, где spec молчит:

- **Порог вместо порога, не вместе с ним:** 80 % из `limits-gate` не проверяется вторично, иначе порог выше 80 % не
  действовал бы. Свой порог Schedule заменяет оба глобальных, и недельный тоже.
- **Предупреждение Vendor-а (`allowed_warning`) run не держит,** хотя вид `automatic` в `limits-gate` его держит: у
  предупреждения нет порога, которым отвечает `mayStart`, и недельное предупреждение останавливало бы run-ы при
  выключенном недельном пороге (Q18).
- **Отказ (`rejected`; у Codex — 100 %) держит run всегда,** и при выключенном пороге, и в окне любого имени, как в
  `limits-gate`: доля 100, порог — его же или 100.
- **Окно Codex выбирает порог по длине:** от суток — недельный, короче — 5-часовой; без длины — по месту (secondary —
  недельный). План с одним недельным окном шлёт его как primary.
- **Недельная доля одной модели Claude** (`seven_day_opus`) под порогом не стоит: Ticket называет 5 часов и 7 дней.
- **Из нескольких окон** называется то, что держит run дольше, как в `limits-gate`.
- **Доля** сравнивается округлённой до сотых процента (`limitWindows`), чтобы «ровно на пороге» не зависело от двоичной
  дроби.
- **Значения в Settings** — 50–100 % шагом 5 и Off у недели; значение вне списка, вписанное в файл руками, показывается.
  Раздел — группа Workflow после Pull requests, значок — часы из набора Assistant-а.

Снимков нет: приложение не запускалось, e2e этого раздела в Ticket-е нет.
