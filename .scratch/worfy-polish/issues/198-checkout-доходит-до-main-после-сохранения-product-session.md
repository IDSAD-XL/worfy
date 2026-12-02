# 198 — После сохранения Product Session основной checkout доходит до main без ручной работы

Type: task
Status: open
Blocked by: None — can start immediately
Review depth: medium
Source: решение владельца 2026-12-02, тема `claude-projects-parity`, Q36 «принимаю»
([просьба](../../../docs/product/claude-projects-parity/для-orchestrator-а-checkout.md)), PR #2528.

## Что происходит

- Сигнал сохранения делает одно чтение, `git status --porcelain=v2 -- docs/product`, и шлёт Orchestrator-у список
  файлов с просьбой о docs PR (`src/main/product/save-signal.ts`). Шага после merge нет.
- После первого сохранения файлы в основном checkout неотслеживаемые, после второго — изменённые. `git checkout` на
  main отказывает в обоих случаях, даже когда содержимое уже равно main. 2026-12-02 checkout отставал на 182 коммита.
- Просьба называет и файлы, равные main: в PR #2528 из 33 названных отличались 5. Старая копия так может откатить
  правку, сделанную в main после прошлого сохранения.

## Что строить

- Просьба о сохранении называет только файлы, которые отличаются от main, по содержимому: у origin/main, а не у HEAD
  checkout-а. Список, равный main целиком, — сообщения нет. Main неизвестен (нет origin, чтение не удалось) — как сейчас,
  и сообщение говорит, что сравнить не удалось.
- Файл, который отстаёт от main (равен прежней его версии, а main с тех пор сменился), назван отдельно: «older than main,
  do not save».
- После merge docs PR основной checkout доходит до main, а правки Product Session, сделанные после сохранения, остаются.
  Где это делается (просьба к Orchestrator-у с точными шагами, worfy сам, скрипт Harness-а), решает исполнитель по
  правилам: ADR-0005 (что worfy пишет в репозиторий Project-а), Product Session не трогает git, worfy не удаляет чужие
  неотслеживаемые файлы. Копия, равная main побайтно, может уйти; отличающаяся — никогда.

## Где в коде

- `src/main/product/save-signal.ts`
- test-ы сигнала сохранения (имена — по коду; `git grep save-signal -- test`)
- `docs/features/` — страница Product Session, если поведение меняется

## Готово, когда

- [ ] Test на временном репозитории: тема сохранена, PR влит, checkout переходит на main.
- [ ] Test: файл, который Product Session изменила после сохранения, остаётся с её правкой.
- [ ] Просьба о сохранении называет только файлы, которые отличаются от main; test с 33 файлами, из которых 5 отличаются.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
