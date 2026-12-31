# 189 — Проверки Assistant для Slack и Jira отказывают, когда у пользователя есть другие коннекторы claude.ai

Type: bug
Status: done 2026-12-02T23:53Z
PR: #2545
Branch: worfy-polish/189
Blocked by: None — can start immediately
Source: вопрос владельца 2026-12-01 по экрану Settings → Assistant → Checks: «Slack: 2 failures in a row…»,
«Jira: 2 failures in a row…» — «В чем может быть проблема?». У владельца в claude.ai восемь коннекторов: Atlassian MCP,
Claude in Chrome, ClickHouse, Datadog, Figma, GitHub, LaunchDarkly, Slack. Разбор оркестратора 2026-12-01 (данные Stable
только читались).

Кто: агент. Глубина review — `medium` (меняется изоляция вызова через чужой коннектор).

## Что происходит

- Проверка источника (`src/main/assistant/sources/connector-check.ts`, около `:86-121`) находит коннектор claude.ai
  своего источника и делает один вызов модели через него (`src/main/vendors/claude/connector-check.ts`).
- Вызов изолирован: управляемые настройки `allowManagedMcpServersOnly: true` и `allowedMcpServers` с одним `serverUrl`
  — адресом своего коннектора (`src/main/vendors/claude/connector-check.ts:177-178`).
- Перед вызовом модели `limitOf` (`:261-266`) отказывает, если Claude Code запустил ещё какой-то сервер, кроме своего,
  со статусом не `disabled` и не `failed`: «Claude Code started <list> next to <connector>».
- Признаки, что проверка каждый раз отказывает до модели: в `assistant-check-marks.json` у `slack` и `jira`
  `failures: 2` и нет `succeededAt`; в `assistant/usage.json` 43 вызова, из них 0 от slack и jira.
- Причина отказа пишется только в console главного процесса (`deps.log`, `connector-check.ts:90-92`): ни в Settings, ни
  в файле её нет, поэтому пользователь видит только «2 failures in a row».
- **Гипотеза, не проверена:** при `allowManagedMcpServersOnly` остальные коннекторы claude.ai Claude Code показывает не
  как `disabled`, а с другим статусом (`pending`, `needs-auth` или похожим), и фильтр `:265` считает их запущенными.
  Какой статус они получают на самом деле — неизвестно: это первый шаг работы.

## Что строить

1. **Сначала диагноз на fixture-е, без настоящего Claude Code.** По документации и типам SDK выяснить, какой статус
   получают серверы, запрещённые `allowedMcpServers`, и записать вывод в «Итог». Если по документации не понять —
   временный лог статусов в отказе (без имён коннекторов пользователя в репозитории) и вопрос в «Итог»: подтверждает
   владелец на своей машине.
2. **Чужие серверы не мешают проверке.** Либо они выключаются в сессии проверки (изоляция остаётся: модель видит только
   инструменты чтения своего коннектора — проверка `usage.mcpTools` в `limitOf` не ослабляется), либо отказ считает
   только серверы, которые действительно отдают инструменты в контекст. Выбор и причина — в «Итог».
3. **Причина отказа видна в Settings.** Последняя причина неудачной проверки сохраняется рядом с отметкой проверки и
   показывается в Settings → Assistant → Checks под строкой «N failures in a row». Без имён других коннекторов
   пользователя в тексте, если они не нужны для понимания.
4. Contract test: пользователь с несколькими коннекторами claude.ai (Slack, Atlassian и ещё два) — проверка Slack и
   проверка Jira доходят до вызова модели; контекст по-прежнему содержит только инструменты своего коннектора.

## Где в коде

- `src/main/vendors/claude/connector-check.ts` — опции сессии (`:170-180`), `limitOf` (`:261-280`).
- `src/main/assistant/sources/connector-check.ts` — запуск проверки и запись неудачи.
- `src/main/assistant/schedule/scheduler.ts` — отметки проверок (`assistant-check-marks.json`).
- Экран Settings → Assistant → Checks (поиск: `grep -rln "failures in a row" src/renderer`).
- Test-ы: `test/unit/connector-check-options.test.ts`, `test/unit/assistant-source-check.test.ts`,
  `test/unit/assistant-slack-recipe.test.ts`, `test/unit/assistant-jira-recipe.test.ts`.
- Страница `docs/features/` об Assistant, если она описывает проверки.

## Готово, когда

- [ ] Вывод шага 1 (какой статус у запрещённых серверов и откуда это известно) — в «Итог».
  - evidence: commit pass · worfy-polish/189: the result of the ticket and the page of the Assistant · - - · f14978672b150efc3fd43c64512deca29a103cb3
  - evidence: review pass · PR #2545 · - - · 6e38ad1a85428eb0d1180209ec7c1f356297ac2c
- [ ] Сначала красный test: несколько коннекторов claude.ai — проверка Slack отказывает до модели; после правки доходит
      до вызова.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-connector-isolation.test.ts` exit 0 · mac - · f14978672b150efc3fd43c64512deca29a103cb3
  - evidence: review pass · PR #2545 · - - · 6e38ad1a85428eb0d1180209ec7c1f356297ac2c
- [ ] Test: в контексте проверки только инструменты чтения своего коннектора — как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/assistant-connector-isolation.test.ts test/unit/assistant-source-check.test.ts` exit 0 · mac - · f14978672b150efc3fd43c64512deca29a103cb3
  - evidence: review pass · PR #2545 · - - · 6e38ad1a85428eb0d1180209ec7c1f356297ac2c
- [ ] Причина последней неудачи видна в Settings → Assistant → Checks; test на это.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-assistant.test.tsx test/unit/assistant-check-scheduler.test.ts` exit 0 · mac - · f14978672b150efc3fd43c64512deca29a103cb3
  - evidence: review pass · PR #2545 · - - · 6e38ad1a85428eb0d1180209ec7c1f356297ac2c
- [ ] (вручную) Сделай: на Stable после обновления открой Settings → Assistant → Checks и подожди проверку Slack и
      Jira → Должно быть: у обеих есть успешная проверка, нет «failures in a row».
  - needs: mac stable
  - check: ../checks/189-5.json
- [ ] Все unit- и contract-test-ы модуля assistant зелёные — exit code в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 40 files of the module, 663 tests, exit 0 · mac - · f14978672b150efc3fd43c64512deca29a103cb3
  - evidence: review pass · PR #2545 · - - · 6e38ad1a85428eb0d1180209ec7c1f356297ac2c
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46987261273/job/143849599506 · ci - · 6e38ad1a85428eb0d1180209ec7c1f356297ac2c

## Итог

**Вывод шага 1: запрещённый сервер Claude Code не показывает совсем, в крайнем случае показывает `failed`.** Гипотеза
о `pending` и `needs-auth` у серверов, которые policy отрезала, не подтвердилась. Claude Code не запускался, модель не
вызывалась. Откуда известно:

- Типы SDK 0.3.332: `McpServerStatus.status` — `connected`, `failed`, `needs-auth`, `pending`, `disabled`. Отдельного
  статуса «запрещён» нет.
- Код пакета SDK 0.3.332 (Claude Code 2.1.332, строки бинарника): список connector-ов claude.ai делится на разрешённые и
  «blocked by enterprise policy» до подключения, в Session идут только разрешённые. Сервер, которого policy запретила уже
  в Session, получает `failed` («Skipping connection (blocked by managed policy)»). Статус `pending` показывает ещё и
  сервер, чей список tools взят из кэша (`cached` → `pending`).
- Spike worfy-mcp-live 11 (2.1.322): сервера, отрезанного policy, в `mcpServerStatus()` нет.

Значит, другие connector-ы видны со статусом, который не `disabled` и не `failed`, только когда allowlist worfy не
действует. `sdk.d.ts` называет такой случай: если на машине есть managed settings администратора (в том числе от
организации, с сервера), `Options.managedSettings` по умолчанию отбрасывается целиком (`parentSettingsBehavior`,
`first-wins`). Тогда стартуют все connector-ы, и проверка отказывает до модели, как в Ticket-е. Так ли это на машине
владельца, отсюда не узнать.

**Вопрос владельцу (проверяет ручной пункт).** Если после обновления Stable проверка снова отказывает, причина теперь
стоит под «N failures in a row». Её текст и отвечает, что случилось. Две причины, которых эта правка не касается:
`claude.ai Slack is pending` — свой connector взят из кэша (`MCP_DISCOVERY_CACHE` Claude Code); `Claude Code did not
start claude.ai Slack` — список connector-ов не успел прийти к первому ответу либо свой connector не пускает
администратор.

**Чужие connector-ы выключены в вызове (первый вариант пункта 2).** К allowlist-у с одним адресом добавлен
`settings.deniedMcpServers` — имена остальных connector-ов пользователя из того же списка, где найден свой. По
`sdk.d.ts` denylist складывается из всех источников настроек и сильнее allowlist-а, поэтому действует и там, где
`managedSettings` отброшен. Почему не второй вариант: статус чужого сервера не говорит, даст ли он tools позже.
`limitOf` по статусам не ослаблен: выключенными считаются только `disabled` и `failed`, а `pending`, `needs-auth`,
`connected` и неизвестный статус отказывают. Проверка `usage.mcpTools` прежняя. Код —
`src/main/vendors/claude/connector-check.ts`, `src/main/assistant/sources/connector-check.ts`.

**Причина последней неудачи.** Проверка бросает `CheckFailure` с причиной; планировщик хранит её в
`assistant-check-marks.json` (`reason`, до 300 знаков) рядом со счётчиком, успех и новый интервал её стирают. Settings
пишет под строкой «N failures in a row» «Last failure: …». Имён других connector-ов в причине нет: вместо них — число и
статусы («Claude Code started 2 other servers (connected, needs-auth) next to claude.ai Slack»), чужой tool — «a tool»,
статус не из списка SDK — `unknown`. Любая другая ошибка (её текст пишет Claude Code) хранится без текста: текст только в
console.

Проверки:

- Красный до правки: `node scripts/vitest-electron.mjs test/contract/assistant-connector-isolation.test.ts` — exit 1,
  проверка Slack: «the call was refused before the model: Claude Code started claude.ai Atlassian, claude.ai Acme Metrics,
  claude.ai Acme Flags next to claude.ai Slack» (имена выдуманы). Красный test для Jira в первом прогоне был красным ещё
  и из-за ошибки в самом test-е (имя экспорта рецепта); что он ловит ту же ошибку, показывают мутанты M1 и M7.
- После правки: 40 файлов модуля (все unit и contract Assistant-а, `connector-check-options`, `settings-assistant`,
  `settings-reset-layout`, `ledger-app-signals`, `usage-service`) — 663 test-а, exit 0.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

Мутанты (12, все красные):

| Мутант | Test |
| --- | --- |
| M1 без `deniedMcpServers`; M7 имена не переданы | `assistant-connector-isolation` |
| M2 своё имя в denylist-е | `connector-check-options` |
| M3 `needs-auth`, M12 `pending` считаются выключенными | `assistant-source-check` |
| M4 статус как есть; M5 чужой tool по имени; M6 чужой tool пропущен | `assistant-source-check` |
| M8 текст любой ошибки в причине; M9 успех, M10 новый интервал не стирают причину | `assistant-check-scheduler` |
| M11 Settings не пишет причину | `settings-assistant` |

Решено без владельца:

- Причина хранится только у проверок со счётчиком неудач (Slack, Jira); у CI основной ветки счётчика нет.
- Имя, которое Claude Code в denylist не берёт (пустое, с пробелами по краям), не передаётся; если такой сервер
  стартует, проверка откажет.
- Имена connector-ов видны в аргументах процесса Claude Code (`ps` того же пользователя), как уже у Session.
- Вне раздела «Где в коде» правлены два файла на пути причины до экрана: `src/shared/assistant/settings-view.ts`,
  `src/main/assistant/settings/panel.ts`.

Известные пределы:

- Connector, который пользователь скрыл своим `deniedMcpServers` в user settings, в список не попадает; если
  `managedSettings` отброшен, проверка откажет (безопасно).
- Серверов из `~/.claude.json` в `others` нет: выключаются по имени только connector-ы claude.ai.

Раунд 1 review: второй connector той же проверки и второй сервер со своим именем закрыты test-ами (оба mutant-а review —
`!connectors.includes(each)` и `server.name !== own.name` — красные); статус из списка connector-ов идёт в причину через
`statusText` (mutant без него красный); test-ы на `claude_ai_Slack_2`, «claude.ai SLACK», причину в 301 знак и причину без
неудач.

Не проверено: вживую, на настоящих connector-ах, — ручной пункт. То, что denylist из `--settings` действует вместе с
managed settings администратора, известно из документации типов, а не из прогона.
