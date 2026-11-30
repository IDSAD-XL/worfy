# 01: macOS e2e на PR — smoke и пути macOS; `windows-e2e` делится по времени

Type: task
Status: done 2026-11-30T05:54Z
PR: #2401
Branch: worfy-dev-speed/01
Blocked by: —
Risk: high
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 1 и 9 (вердикт critic-а); «Откуда», CI; «Ticket-ы», 01;
[critic 2026-11-29](../../../docs/product/critic/worfy-dev-speed-2026-11-29.md), возражения 1 и 2, «Alternative»

Кто: агент. Глубина ревью — `high`, затем max-review (`Risk: high`: условие `ci-ok`). Платформенный PR (workflow CI):
Windows verdict — job `windows / full-suite` того же run-а (ADR-0083).

## Что сделать

`macos-e2e` — critical path в 81 % code run-ов PR: три shard-а по 21–23 min и очередь macOS runner-ов (5 на весь
план). Когда macOS на PR станет коротким, critical path — `windows-e2e`: в 15 из 19 последних зелёных run-ов PR его
последний shard кончался через 16–22 min после старта run-а (critic, возражение 1). Он делится Playwright-овским
`--shard` по числу test-ов, не по времени (`scripts/ci-scope.mjs:218-222`).

1. **`macos-e2e` на PR — smoke и пути macOS.**
   - Smoke набор: один shard, список spec-ов в одном месте (`scripts/e2e-specs.table.json` или рядом): запуск
     приложения и первое окно, меню приложения, Dock, уведомления, spec-и, которые зависят от упаковки; цель ≤ 7 min
     (медиана shard-а «e2e по путям» сейчас 6,8 min).
   - Плюс spec-и путей macOS: diff задел путь, который `scripts/ci-scope.mjs` уже считает путём macOS (правило
     worfy-throughput 61).
   - PR без кода приложения — `macos-e2e` не идёт, как сейчас. Push в `main` — полный `macos-e2e` в трёх shard-ах, как
     сейчас; красный — правило красного `main`.
2. **`windows-e2e` делится по времени.** С Playwright `--shard` на `scripts/e2e-shard.mjs` по `test/e2e/timings.json`,
   как `macos-e2e`. Если времена macOS делят Windows плохо (shard-ы расходятся больше чем на 20 %), — свои времена
   Windows (колонка или файл рядом, из отчётов job-а `windows-e2e`). Число shard-ов (`E2E_SHARDS['windows-e2e']`) —
   столько, чтобы самый долгий shard вместе с установкой был ≤ 10 min. Windows runner-ы делят предел 20 job-ов с Linux
   (worfy-throughput 59, «Итог»): число shard-ов и Linux job-ов одного run-а — в «Итог».
3. Набор spec-ов `windows-e2e` на PR не меняется: те же файлы, что выбирает `changes` (вывод `e2e-files`).
4. Шапка `.github/workflows/ci.yml` и абзац о macOS runner-ах («a pull request asks for at most 4 of them») — по
   новому правилу.
5. ADR-0083: dated Amendment — macOS e2e на PR: smoke и пути macOS, полный набор — на push в `main`; `windows-e2e` —
   по времени, `scripts/e2e-shard.mjs` (бриф называет этот Amendment, правило implementer-а 2026-11-12).
6. Feature page о job-ах CI (`docs/features/gate-and-github.md`) — те же факты.

## Где в коде

- `.github/workflows/ci.yml` (шапка `:1-100`, `changes` `:133`, `macos-e2e` `:365`, `windows-e2e` `:530`, `ci-ok` `:607`)
- `scripts/ci-scope.mjs` (`E2E_SHARDS` `:222`, выводы `expect`, `e2e-files`, `macos-e2e-shards`, `windows-e2e-shards`)
- `scripts/e2e-shard.mjs`, `scripts/e2e-specs.table.json`, `test/e2e/timings.json`
- `test/contract/ci-workflow.test.ts`, `test/contract/ci-scope-e2e.test.ts`, `test/unit/e2e-shard.test.ts`
- `docs/adr/0083-ci-ok-on-every-pr-is-the-merge-condition.md` (Amendment), `docs/features/gate-and-github.md`

## Готово, когда

- [ ] `test/contract/ci-scope-e2e.test.ts`: diff только в приложении → `macos-e2e` получает smoke набор; diff в пути
      macOS → ещё и spec-и этого пути; push в `main` → все spec-и в трёх shard-ах; только документы → ни одного e2e
      job-а — красный до правки, exit 0 после.
  - evidence: test-run pass · `pnpm test test/contract/ci-scope-e2e.test.ts` exit 0 · mac - · 2447443da89c3ecaf340d7e1ade1a3401c0cbcee
  - evidence: review pass · PR #2401 · - - · c5390bb42eb4c978d1b9e66b33f7b791a99b043c
- [ ] `test/contract/ci-workflow.test.ts`: `windows-e2e` берёт свои файлы из `scripts/e2e-shard.mjs`, без `--shard`
      Playwright — красный до правки, exit 0 после.
  - evidence: test-run pass · `pnpm test test/contract/ci-workflow.test.ts` exit 0 · mac - · 2447443da89c3ecaf340d7e1ade1a3401c0cbcee
  - evidence: review pass · PR #2401 · - - · c5390bb42eb4c978d1b9e66b33f7b791a99b043c
- [ ] `test/unit/e2e-shard.test.ts`: делёж по временам Windows (если они есть) и новое число shard-ов дают shard-ы не
      дольше 10 min по таблице — exit 0.
  - evidence: test-run pass · `pnpm test test/unit/e2e-shard.test.ts` exit 0 · mac - · 2447443da89c3ecaf340d7e1ade1a3401c0cbcee
  - evidence: review pass · PR #2401 · - - · c5390bb42eb4c978d1b9e66b33f7b791a99b043c
- [ ] Run CI этого PR с кодом, который гоняет все spec-и (последний head): самый долгий shard `windows-e2e` вместе с
      установкой ≤ 10 min, smoke shard `macos-e2e` ≤ 7 min, wall time попытки ≤ 15 min; ссылка на run и числа в «Итог».
      Медиана по окну после merge — Ticket 10.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46360005816/job/141660669709 · ci - · c5390bb42eb4c978d1b9e66b33f7b791a99b043c
- [ ] ADR-0083 Amendment и feature page называют новое правило; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0;
      `ci-ok` зелёный на head PR, включая Windows verdict.
  - evidence: review pass · PR #2401 · - - · c5390bb42eb4c978d1b9e66b33f7b791a99b043c

## Итог

- **macOS на PR.** `macos-e2e` гоняет smoke набор — `smoke` в `scripts/e2e-specs.table.json`: `launch`, `window`,
  `shortcuts` (меню приложения), `quiet-windows` (Dock), `linked-notify` (уведомления), `packaged`, `terminal`
  (node-pty) — 157,6 s test-ов по таблице macOS, один shard; установка macOS job-а в замеренных run-ах — до 133 s,
  итого ≈ 4,8 min (≤ 7 min). Рядом — spec-и, которые таблица даёт путям macOS diff-а (`macosE2e` в
  `scripts/ci-scope.mjs`, вывод `macos-e2e-files`); путь macOS, который таблица не сужает (`package.json`,
  `src/main/menu.ts`, вход сборки, `ci.yml` с job-ами e2e), — все spec-и в 3 shard-ах. Push в `main` — как раньше.
- **Windows.** Времена macOS делят Windows плохо: 8 shard-ов по 331–427 s времени Windows, на 29 % врозь (порог
  Ticket-а — 20 %). Поэтому в `test/e2e/timings.json` — колонка `windows`: медиана по 5 push-run-ам `main`
  (46213027954, 46209712347, 46192231946, 46184454788, 46169321432), 20 job-ов `windows-e2e`; 9 spec-ов, у которых на
  Windows пропущен каждый test, — 0 s. По ней 8 shard-ов — 362–364 s. Самый долгий shard в каждом из пяти run-ов при
  таком делении — 345–433 s test-ов; установка job-а (job минус test-ы) — 85–137 s; итого ≤ 570 s (≤ 10 min).
  `E2E_SHARDS['windows-e2e']` = 8. Набор spec-ов на PR — прежний `e2e-files`.
- **Job-ы одного run-а.** Linux и Windows одновременно: `lint-typecheck` 1, `linux-tests` 4, `windows` 5,
  `windows-e2e` 8 — 18 из общего предела 20 (`changes` и `ci-ok` — до и после). Второй run PR в то же время ждёт
  runner-ов.
- **Красный test сначала.** До кода 27 test-ов в `test/unit/e2e-shard.test.ts`, `test/contract/ci-scope-e2e.test.ts`,
  `test/contract/ci-workflow.test.ts` — красные: 24 видны на Mac (exit 1), ещё 3 — test-ы PowerShell, на Mac пропущены,
  красные на Linux; после кода — exit 0.
- **Review round 1 (PR #2401).** Job `changes` не отдавал вывод `macos-e2e-files` — smoke shard гонял бы все spec-и;
  добавлен, и contract test теперь сверяет каждый вывод, который читает job, с `outputs:` и с тем, что пишет
  `ci-scope.mjs`. В `macos-e2e` идут ещё изменённые spec-файлы и выбранные spec-и с 0 s на Windows (каждый test
  пропущен); когда таких — все выбранные, `windows-e2e` не стартует. PR, где Windows гоняет все spec-и, даёт macOS
  smoke и 9 таких spec-ов — 16 файлов, ≈ 237 s test-ов плюс до 133 s установки, ≈ 6,2 min, один shard. Красными до
  правки были 10 test-ов; каждая правка проверена мутантом (8 мутантов, все красные). Оставшаяся цена: регрессия,
  видная только на macOS, в spec-е, который идёт и на Windows и не изменён в PR, всплывает на push-run-е `main`.
- **Review round 2 (PR #2401).** Изменённый PR-ом spec-файл не считается пропущенным на Windows: его 0 s взяты из
  run-ов `main` до правки, а правка могла снять `test.skip` для win32. PR, который меняет только
  `test/e2e/terminal-ai-fix.spec.ts`, гоняет этот файл и на `windows-e2e`. До правки красным был 1 test; ещё 1 test —
  набор, где 0 s смешаны с ненулевыми spec-ами. Оба мутанта (убрать проверку `code`, `every` → `some`) — красные.
- **Замер в CI этого PR.** Этот PR правит job-ы e2e в `ci.yml` — путь macOS, который таблица не сужает, — поэтому
  его run гоняет все spec-и в 3 shard-ах macOS и 8 Windows: smoke shard `macos-e2e` в нём не виден. Run
  [46232558300](https://github.com/IDSAD-XL/worfy/actions/runs/46232558300) (head round 1, `8e3cc63c6`, `ci-ok` success):
  `windows-e2e` 8 shard-ов — 5,9–9,3 min каждый вместе с установкой, последний кончился через 9,5 min после старта
  run-а (≤ 10 min). Wall time попытки — 23 min: его держали полные `macos-e2e` 20,1–22,6 min, которые этот PR
  гоняет из-за правки `ci.yml`. Smoke shard ≤ 7 min и wall time ≤ 15 min — первым PR с кодом приложения после merge,
  Ticket 10.
