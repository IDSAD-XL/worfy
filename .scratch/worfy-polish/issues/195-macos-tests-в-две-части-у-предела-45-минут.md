# 195 — macos-tests в две части: полный набор идёт 41–45 минут при лимите job-а 45

Type: task
Status: done 2026-12-02T15:35Z
PR: #2520
Branch: worfy-polish/195
Blocked by: None — can start immediately
Review depth: medium
Source: main run 46869624041 (7607fb479, #2516), 2026-12-02.

## Что происходит

На push в `main` job `macos-tests` гонит весь `pnpm test` одним job-ом с `timeout-minutes: 45`. 2026-12-02 он шёл
40:40 (4774b9ae3), 43:31 (181175e67), 43:53 (c3cf44866), 44:53 (e1117ce4f), а на 7607fb479 упёрся в лимит и был
отменён: test-ы шли до последней секунды, упавших нет. Отменённый job делает `ci-ok` красным. Комментарий
`ci.yml` у лимита говорит, что набор помещается больше двух раз, — это больше не верно. Лимит не поднимается (правило
владельца).

## Что строить

- Полный набор на macOS (push в `main`) — в две части или больше: `vitest --shard`, как у `linux-tests`. Число
  частей — по измеренному времени, каждая часть не дольше 30 минут. `HARNESS_SCRIPTS_PART` — чтобы файл Harness
  shell test-ов шёл один раз.
- PR с частичным списком файлов (`macos-tests-files`) остаётся одним job-ом, если это дешевле.
- Всё, что читает имя job-а `macos-tests` (`ci-ok`, `scripts/ci-scope.mjs`, `land`, test-ы CI), знает о частях.
- Комментарий у `timeout-minutes` исправлен.

## Где в коде

- `.github/workflows/ci.yml`
- `scripts/ci-scope.mjs`
- `test/contract/ci-workflow.test.ts`
- `docs/adr/0083-ci-ok-on-every-pr-is-the-merge-condition.md`

## Готово, когда

- [ ] Contract test CI закрепляет части `macos-tests` и то, что `ci-ok` ждёт каждую
  - evidence: test-run pass · `pnpm test test/contract/ci-workflow.test.ts` exit 0 · mac - · 776a7f75f76c72bf2d1ec9b28d9177fe2454aa87
  - evidence: review pass · PR #2520 · - - · c348623cd41f46a9d865804ed9efe32b10523e30
- [ ] На main run после merge каждая часть короче 30 минут, все test-файлы прошли (сумма файлов частей равна набору)
  - evidence: review pass · PR #2520 · - - · c348623cd41f46a9d865804ed9efe32b10523e30
- [ ] Лимиты времени не подняты
  - evidence: test-run pass · `pnpm test test/contract/ci-workflow.test.ts` exit 0 (timeout-minutes 45 pinned) · mac - · 776a7f75f76c72bf2d1ec9b28d9177fe2454aa87
  - evidence: review pass · PR #2520 · - - · c348623cd41f46a9d865804ed9efe32b10523e30
- [ ] `ci-ok` зелёный на PR
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46907412559/job/143583972309 · ci - · c348623cd41f46a9d865804ed9efe32b10523e30

## Итог

Полный набор `macos-tests` (push в `main`, ручной `full-macos`, нечитаемый diff, PR без списка) идёт в трёх частях,
список PR — в одной `1/1`; PR не просит больше macOS runner-ов. Части задаёт `MACOS_TESTS_SHARDS` и вывод
`macos-tests-shards` из `scripts/ci-scope.mjs`, job берёт их в matrix. В каждой части `vitest --shard` без файлов Harness
shell test-ов, затем их доля `i/n` (`HARNESS_SCRIPTS_PART`), как в `linux-tests`. Лимит 45 min и пределы test-ов не
менялись, `ci-ok` ждёт job `macos-tests` с одним итогом на все части. Amendment 2026-12-02 в ADR-0083.

Почему три, а не две: `vitest --shard` делит по хешу пути. По временам test-файлов полного run-а на Mac владельца (без
Harness shell test-ов, 3815 s) две части получают 64 % и 36 % работы, три — 45 %, 29 % и 26 %. Время run-ов на
runner-е по файлам не снято: лог job-а на GitHub не скачан (предел в 4 вызова `gh`).

Цена: push в `main` просит 7 macOS job-ов при пределе 5, два ждут; у каждой лишней части около 2 min подготовки.

Команды: `pnpm test test/contract/ci-workflow.test.ts` до правки — exit 1 (11 test-ов), после — exit 0 (320 прошли, 5 пропущены);
`pnpm test` на `ci-scope-e2e`, `windows-tests-workflow`, `ci-install-zsh`, `auto-approve-shell-sh`, `affected-tests`,
`dev-speed`, `e2e-shard`, `verification-paths` — exit 0; `pnpm lint` — exit 0; `pnpm typecheck` — exit 0 (до правки
типа в test-е — exit 2); `gate fast` — exit 0, green; `evidence-check --changed` — exit 0. Восемь мутантов — красные.

Проверяет только run после merge: каждая часть короче 30 min и сумма файлов частей (пункт 2); `ci-ok` на PR (пункт 4).
