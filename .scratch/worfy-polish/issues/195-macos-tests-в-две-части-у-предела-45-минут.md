# 195 — macos-tests в две части: полный набор идёт 41–45 минут при лимите job-а 45

Type: task
Status: claimed 2026-12-02T14:09Z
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
- [ ] На main run после merge каждая часть короче 30 минут, все test-файлы прошли (сумма файлов частей равна набору)
- [ ] Лимиты времени не подняты
- [ ] `ci-ok` зелёный на PR
