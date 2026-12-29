# 07: Обновление Stable на границе Wave — worfy перезапускается после Wave и продолжает Epic сам

Type: task
Status: done 2026-11-29T09:11Z
PR: #2402
Branch: worfy-dev-speed/07
Blocked by: —
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 12 (Q3 (а)); «Откуда», «Ожидание владельца»; «Ticket-ы»,
07; [worfy-continuity](../../worfy-continuity/spec.md) (ADR-0108)

Кто: агент. Глубина ревью — `high`. Платформенный PR (перезапуск и Update на macOS и Windows): Windows verdict до merge.

## Что сделать

Обновление Stable copy останавливало работу не меньше 21 раза за месяц, ночью работа после него не продолжалась.
Что есть: «Restart when idle» сам перезапускает worfy, когда ничего не работает (`src/main/update/idle.ts:43`,
`docs/features/updates.md`, «The restart»); после старта Session, оборванная меньше часа назад, получает продолжение
(`src/main/agent/continuity.ts`, ADR-0108). Чего нет: установка ждёт нажатия; Orchestrator, который ведёт Wave-ы
подряд, не простаивает никогда; простаивавшая Session Orchestrator-а продолжения не получает.

1. **Настройка** «Install updates at a Wave boundary» (`app-settings.json`, рядом с `autoUpdate`,
   `src/shared/settings/app-settings.ts:343`), по умолчанию выключена; включение — согласие владельца на перезапуск
   без нажатия. Settings → Updates, строка с пояснением.
2. **Граница Wave.** Обновление готово (`build.phase === 'ready'`) и настройка включена: worfy пишет Session
   Orchestrator-а каждого Project-а с идущим Epic-ом сообщение «Update <version> is ready: finish this Wave, start no new
   one» (один раз на обновление). Правило Orchestrator-а (`harness/hooks/rules/orchestrator.md`): после такого сообщения
   новые implementer-ы не запускаются, Wave доводится до merge и отчёта, `wave-brief` сохраняется (skill `epic-wave`,
   раздел 5).
3. **Перезапуск.** Дальше — существующий «Restart when idle» (`src/main/update/restart.ts`): тишина → перезапуск. Пока
   Wave не дошла до конца, ничего не меняется. Предел — 3 h с сообщения: потом toast владельцу, перезапуска нет.
4. **Продолжение.** После старта новой копии, если перезапуск был по п. 3: Session Orchestrator-а получает
   сообщение «worfy updated to <version>; continue <epic>» и текст `wave-brief` её Epic-а (`harness/bin/wave-brief`),
   даже если до перезапуска она простаивала; строка `notice` в Session view. Session продолжает по «How to resume a wave»
   и берёт следующую Wave. Правило часа и предел продолжений worfy-continuity (2 в час) — те же.
5. Autopilot Run на границе Wave — как сейчас (ADR-0108): этот Ticket его не меняет.
6. Тексты: `docs/features/updates.md` (en) и перевод в `docs/features/ru/`; ADR-0108 — dated Amendment о перезапуске на
   границе Wave (бриф называет его).

## Где в коде

- `src/shared/settings/app-settings.ts`, Settings → Updates (`src/renderer/settings/`)
- `src/main/update/restart.ts`, `idle.ts`, `src/main/ipc/update.ts`
- `src/main/agent/continuity.ts`, `src/shared/agent/continue-plan.ts`
- `harness/hooks/rules/orchestrator.md`; `harness/bin/wave-brief` (только вызвать)
- test-ы: `test/unit/` и `test/contract/` рядом с `update` и `continuity` (найти при claim: `ls test/*/ | grep -i -E
  'update|continu'`)
- `docs/features/updates.md`, `docs/features/ru/updates.md`, `docs/adr/0108-work-continues-after-a-restart-of-worfy.md`

## Готово, когда

- [ ] Unit test настройки: по умолчанию выключена; включённая и `ready` → одно сообщение «finish this Wave» в Session
      Orchestrator-а на обновление; выключенная → ничего — красный до правки, exit 0 после.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/update-wave-boundary.test.ts test/contract/app-settings.test.ts test/unit/updates-block.test.tsx` exit 0 · mac - · fd09339c2d6bad1c0c400abc44f059f9232a3fbe
  - evidence: review pass · PR #2402 · - - · 3ff6b6d118526884d57d87621f6464251d9673dc
- [ ] Contract test перезапуска: Wave в работе → перезапуска нет; тихо → перезапуск; 3 h без тишины → toast, без
      перезапуска — exit 0.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts test/unit/update-toasts.test.tsx` exit 0 · mac - · fd09339c2d6bad1c0c400abc44f059f9232a3fbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <50 unit and contract test files of update, continuity, orchestrator, app-settings>` exit 0 · mac - · 379eec703da4b724cfb347558642d3f9c50b5feb
  - evidence: review pass · PR #2402 · - - · 3ff6b6d118526884d57d87621f6464251d9673dc
- [ ] Contract test продолжения: после перезапуска по границе Wave простаивавшая Session Orchestrator-а получает
      «worfy updated to <version>; continue <epic>» с `wave-brief`; третий перезапуск за час — без продолжения — exit 0.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts` exit 0 · mac - · fd09339c2d6bad1c0c400abc44f059f9232a3fbe
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/update-wave-boundary.test.ts test/unit/update-wave-boundary.test.ts` exit 0 · mac - · 379eec703da4b724cfb347558642d3f9c50b5feb
  - evidence: review pass · PR #2402 · - - · 3ff6b6d118526884d57d87621f6464251d9673dc
- [ ] `harness/hooks/rules/orchestrator.md` называет шаг после «finish this Wave»; `rules-hooks.test.sh` и предел
      10 000 знаков (`harness/hooks/inject-rules.mjs:47`) — exit 0.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · fd09339c2d6bad1c0c400abc44f059f9232a3fbe
  - evidence: review pass · PR #2402 · - - · 3ff6b6d118526884d57d87621f6464251d9673dc
- [ ] Feature page en и ru, ADR-0108 Amendment; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный
      на head PR, включая Windows verdict.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46242257527/job/141293245688 · ci - · 3ff6b6d118526884d57d87621f6464251d9673dc
- [x] (вручную, после обновления Stable copy) Обновление во время Wave: Wave дошла до конца, worfy перезапустился,
      следующая Wave началась без слова владельца — Ticket 11.
  - evidence: owner-check pass · 2026-12-29: accepted by use, not checked: the owner accepted the list of features in daily use · mac stable · adb9a18a1bc883b8febb5b508c30ee7f415abbf8

## Итог

Настройка «Install updates at a Wave boundary» (`installAtWaveBoundary`, по умолчанию выключена) — в
`app-settings.json` и Settings → General → Updates. Включена и сборка `ready`: `src/main/update/wave-boundary.ts`
пишет Orchestrator-у каждого Project-а с Epic-ом в работе (больше всего Ticket-ов в `work`; Orchestrator открыт, Run его
не держит) одно сообщение «Update <version> is ready: finish this Wave, start no new one» на Update и держит wish
«Restart when idle»; через 3 h без тишины wish снимается, `waveBoundary.expired` даёт toast «worfy <version> did not
restart: the Wave did not end within 3 h». `restart.json` такого перезапуска несёт `waveBoundary`; после старта
`continuity.ts` (шаг 6) шлёт Orchestrator-у «worfy updated to <version>; continue <epic>.» с текстом `wave-brief` и
строку `notice`, даже простаивавшему; правило часа и cap 2 в час — те же, счёт в `update/state.json`
(`waveContinued`). Правило Orchestrator-а — раздел «An Update at a Wave boundary» в `harness/hooks/rules/orchestrator.md`.
Страница `docs/features/updates.md` и перевод, ADR-0108 — Amendment 2026-11-29.

Красный test до правки: новые `test/unit/update-wave-boundary.test.ts` и `test/contract/update-wave-boundary.test.ts`
не загружались без модуля (FAIL обоих файлов), новые случаи в `test/contract/app-settings.test.ts`,
`test/unit/update-toasts.test.tsx`, `test/unit/updates-block.test.tsx` падали (3 failed) — exit 1; после правки exit 0.

Вне следа Ticket-а, но нужны для работы: `src/main/settings/store.ts` (хранение настройки),
`src/main/agent/orchestrator.ts` (`liveSession` — Session открытого Orchestrator-а, ничего не открывая),
`src/main/agent/app-orchestrators.ts` (wiring продолжения), `src/renderer/update/toasts.ts` (toast 3 h).

Review round 1 (REJECTED), исправлено: неудачная установка этой сборки (`lastRestart.ok: false`) кончает ожидание с
`failed` и больше не ставит «Restart when idle» — петли перезапусков нет; `restart.json` любой установки этой сборки во
время ожидания («Restart now» тоже) несёт `waveBoundary`; ожидание снимает только wish, который ставило само, — нажатие
владельца (`ownerAsked` из `UpdateService.restart`, или wish до готовности сборки) переживает конец 3 h и выключенный
переключатель; запись `waveBoundary` пишется до первого сообщения, Project — только после удачного send; Orchestrator с
записью только очереди продолжение получает. Новые test-ы были красными до правки; 22 mutant-а решений — красные (запуск в round 1 передавал файлы test-ов одним аргументом и test-ов не находил — его вывод о mutant-ах недействителен).

CI round 2 (красный e2e на 48a8539a0), исправлено: окно берёт `update.changed` без schema, и snapshot без поля `waveBoundary`
(так шлют e2e-specs `update-settings`, `toolbar`, `footer`) ронял `drawWaveBoundary` с TypeError; throw в listener-е
Update store останавливал остальные listener-ы — chip и Settings не видели snapshot. Теперь `waveBoundary ?? null`;
новый случай в `test/unit/update-toasts.test.tsx` красный до правки (exit 1), после — exit 0. Specs не менялись.
