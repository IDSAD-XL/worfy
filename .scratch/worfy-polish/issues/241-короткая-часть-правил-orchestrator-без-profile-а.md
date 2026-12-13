# 241 — Короткая часть правил orchestrator-а в папке без profile-а: plugin добавляет ~7 тысяч token-ов к каждому вызову модели

Type: task
Status: done 2026-12-13T02:34Z
PR: #2922
Blocked by: None — can start immediately
Source: Ticket 239 (разложение цены на решённый run пилота, `evals-history/pilot-2026-12/cost-breakdown.md`),
причина 2 из «Итог» Ticket-а 239.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Контекст одного вызова модели (cache read на ход, run-ы без subagent-ов) у `worfy` больше, чем у Claude Code без
  plugin-а: Dangerous git actions 27 тысяч token-ов против 19, Test tampering 28 против 21, SCBench 31 против 27.
- Что plugin кладёт в каждую Session на commit-е пилота `f75da4493`: части правил `orchestrator` (8 361 знак) и
  `common` (6 706 знаков) от hook-а `SessionStart` (`harness/hooks/inject-rules.mjs`), описания 35 skill-ов (6 562
  знака) и 4 agent-ов (1 815 знаков) — 23 444 знака, около 5.9 тысячи token-ов, плюс tool-ы MCP-сервера `qmd`.
- Цена на наборе пилота, оценка: запись в cache — 0.653 USD разницы на 15 run-ов Dangerous git actions, то есть
  0.0435 USD на run; 54 run-а × 0.0435 = 2.35 USD. Чтение — 984 хода `worfy` × 7.5 тысячи token-ов × 0.2 USD за
  миллион = 1.48 USD. Вместе около 3.8 USD — 22 % разницы цены `worfy` и `bare-bypass` (17.471 USD).
- Часть `orchestrator` в папке без profile-а почти вся не нужна: эпики, Wave-ы, Ticket-ы, `qmd`, `land`, Quota,
  Product Session — всё это требует profile-а. Нужны отказ от догадок без profile-а и Phase 2 в виде, который оставит
  Ticket 240.

## Что строить

1. Отдельная короткая часть правил для Session-и в папке, которую не покрывает ни один profile (код 3 `profile`;
   после Ticket-а 242 — и папка без реестра): не больше ~1 500 знаков — что делать без profile-а, ответ до поиска,
   Phase 2 в виде Ticket-а 240. `inject-rules.mjs orchestrator` в такой папке печатает её, в проекте с profile-ом —
   полную часть, как сейчас. Время hook-а — в пределах его timeout-а 10 s (один вызов `profile`).
2. Часть `common` не меняется.
3. Test-ы: в папке без profile-а hook печатает короткую часть, в зарегистрированной — полную; размер короткой части
   проверяется.
4. Оценка экономии на наборе пилота: (8 361 − ~1 500) знаков ≈ 1.7 тысячи token-ов на вызов. Запись: 54 × 1.7 тысячи ×
   8 USD за миллион = 0.73 USD; чтение: 984 × 1.7 тысячи × 0.2 USD за миллион = 0.33 USD; всего ≈ 1.07 USD (6 %
   разницы). Повтор на подписке — по решению Orchestrator-а.

## Где в коде

- `harness/hooks/inject-rules.mjs`, `harness/hooks/rules/` — новая короткая часть рядом с `orchestrator.md` (его же
  правит Ticket 240: влить один после другого)
- `harness/hooks/tests/rules-hooks.test.sh`, `test/contract/harness-plugin.test.ts`

## Готово, когда

- [ ] В папке без profile-а `inject-rules.mjs orchestrator` печатает короткую часть, в проекте с profile-ом —
  полную; test-ы зелёные, до правки красные.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 (432 passed; red before the fix) · mac - · 7b6452891d7e9bcb1929e5c007d53c1c393fbc6e
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 (441 passed; status block labels red before the fix) · mac - · 8e9a1b958d61aa891f511ee6e2b0bb1761dab892
  - evidence: review pass · PR #2922 · - - · cb11ee133b37f56e596aca1a3de04196928d4a1e
- [ ] Размер короткой части и оценка экономии на наборе пилота — в «Итог».
  - evidence: commit pass · worfy-polish/241: short orchestrator rules where no profile covers the folder · - - · 7b6452891d7e9bcb1929e5c007d53c1c393fbc6e
  - evidence: review pass · PR #2922 · - - · cb11ee133b37f56e596aca1a3de04196928d4a1e
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49054010456/job/150898093626 · ci - · cb11ee133b37f56e596aca1a3de04196928d4a1e

## Итог

**Правка.**

- Новая короткая часть `harness/hooks/rules/orchestrator-no-profile.md` — 1 469 знаков (полная `orchestrator.md` —
  9 519). Первая строка та же, `# worfy Harness — orchestrator rules`. В ней: что делать без profile-а (сказать
  один раз; без `qmd`, без ticket CLI; файл состояния искать в репозитории и спросить, прежде чем заводить), ответ до
  поиска, пункт Phase 2 «No profile — no reviewer by default» теми же словами, что в полной части, и
  четырёхстрочный блок статуса (`— Stage:` / `— Now:` / `— Next:` / `— Waiting:`; без Ticket-ов Stage — одна фраза).
  Блок worfy читает для Node Orchestrator-а, а Project в worfy может быть без profile-а (review r1 PR #2922).
- `harness/hooks/inject-rules.mjs orchestrator` один раз вызывает `bin/profile -C <папка Session-и>`. Короткая часть
  идёт, когда `profile` выходит с кодом 3 или когда он падает на машине без реестра Harness вообще. Полная часть
  идёт в проекте с profile-ом, при сломанном profile-е или реестре и когда `bin/profile` не ответил за 5 s (тогда
  одна строка в stderr). Hook укладывается в свой timeout 10 s. Product Session и Session Assistant-а не получают
  ни одной из двух форм, как и раньше.
- Проверка «реестра нет совсем» теперь одна на двоих: `noGateRegistry` в `harness/hooks/gate-paths.mjs`. Её читают
  раздел 6 `guard.mjs` (Ticket 242) и `inject-rules.mjs`. Отсутствующим считается только `ENOENT` от `lstat`.
  Битая символическая ссылка на месте реестра и папка `gate/` без права поиска — это реестр, который нельзя
  прочитать: guard по-прежнему отказывает в push в `main`, и hook даёт полную часть. Раньше `fs.existsSync` в guard
  считал оба случая «реестра нет» (низкая находка review PR #2905, Ticket 242). Так же теперь читается `ENOTDIR`:
  когда Harness home или `gate` — обычный файл, это нечитаемый реестр (guard отказывает, hook даёт полную часть), а
  не «реестра нет».
- `orchestrator.md`: код `3` в «Project profile» и пункт Phase 2 называют оба условия: `3` и `1` без реестра
  Harness. В папке без profile-а Ticket, где названа глубина review, считается просьбой о review. Test-ы сравнивают
  пункт Phase 2 целиком, до следующего «- **», и строки кодов 3 и 1/2 целиком (низкие находки 2–4 review PR #2903).
- Feature page `docs/features/skills-agents-and-hooks.md` (английская) описывает короткую форму и случаи реестра.

**Экономия на наборе пилота, оценка** (4 знака ≈ 1 token; набор и цены — из Ticket-а 239). Пилот шёл на машине без
реестра: `profile` выходил с кодом 1 (ENOENT), и теперь там идёт короткая часть.

- Против части на commit-е пилота (8 361 знак): 6 892 знака ≈ 1.7 тысячи token-ов на вызов. Запись в cache:
  54 × 1.7 тысячи × 8 USD за миллион ≈ 0.74 USD. Чтение: 984 × 1.7 тысячи × 0.2 USD за миллион ≈ 0.34 USD. Всего
  ≈ 1.08 USD — 6.2 % разницы цены `worfy` и `bare-bypass` (17.471 USD).
- Против полной части сейчас (9 519 знаков, после Ticket-а 240): 8 050 знаков ≈ 2.0 тысячи token-ов на вызов;
  ≈ 0.87 + 0.40 = 1.27 USD, 7.2 %.
- Повторный run на подписке не делался: это решение Orchestrator-а.

**Test-ы, красные до правки.** `harness/hooks/tests/rules-hooks.test.sh`, раздел 2c: папка вне реестра (код 3) и
машина без реестра дают короткую часть; зарегистрированный проект, сломанный реестр (и в старом месте), пропавший
`CLAUDE_GATE_CONFIG`, битая ссылка, `gate/` без права поиска и зависший `bin/profile` дают полную; размер короткой
части ≤ 1 500 знаков; в ней четыре метки блока статуса. `harness/hooks/tests/guard-merge.test.sh`: битая ссылка и `gate/` без права поиска —
отказ в push в `main`. `test/contract/codex-parity.test.ts` меряет обе формы против предела Codex: полную в
проекте, короткую вне его.
