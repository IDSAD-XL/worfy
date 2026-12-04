# 209 — `/worfy:to-spec` пишет таблицу Wave-ов, которую читает `/worfy:epic-wave`

Type: task
Status: open
Blocked by: None — can start immediately
Source: решение владельца 2026-11-09 (тема roadmap-worfy, разбор критика, «по всему да») —
[черновик worfy-harness-standalone](../../../docs/product/roadmap-worfy/drafts/worfy-harness-standalone.md), раздел «До
Epic-а: Ticket `worfy-polish`»; [критик](../../../docs/product/critic/worfy-harness-standalone-2026-11-09.md),
возражение 2; [spec Epic-а](../../worfy-harness-standalone/spec.md), история 10.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Черновик просит один Ticket `worfy-polish` до Epic-а worfy-harness-standalone (Harness без приложения worfy): оба
  skill-а планирования пишут то, что читает Wave. Первая половина уже в `main`: `/worfy:to-tickets` пишет секцию
  «done» по Profile-у (`harness/skills/to-tickets/SKILL.md:62`, PR #1871). Этот Ticket — вторая половина.
- Шаблон spec-а в `harness/skills/to-spec/SKILL.md` не знает Wave-ов: в нём нет ни раздела, ни слова «wave».
- `/worfy:epic-wave` на «run wave N of epic X» берёт Ticket-ы строки N таблицы плана из раздела Wave-ов spec-а
  (`harness/skills/epic-wave/step-1-preflight.md:140-141`). В spec-е, который написал `/worfy:to-spec`, такой таблицы
  нет, и команда Wave в новом Project-е не работает.
- Ticket 10 Epic-а worfy-harness-standalone (приёмка владельцем) ждёт этот Ticket.

## Что строить

1. Шаблон spec-а `/worfy:to-spec` получает раздел Wave-ов: таблица, в строке — номер Wave, номера Ticket-ов через
   запятую и пробел (`05, 06`) и почему так. Это та форма, которую читает `/worfy:epic-wave`.
2. Правило заполнения в тексте skill-а: Ticket-ы одной Wave не ждут друг друга (`Blocked by:`) и не делят файлы своего
   trail-а; Wave идут по порядку зависимостей. Если Ticket-ы ещё не нарезаны, таблица заполняется после
   `/worfy:to-tickets` — skill говорит это прямо.
3. Текст skill-а — на английском (Harness English-only, ADR-0074).

## Где в коде

- `harness/skills/to-spec/SKILL.md` — шаблон spec-а и правило таблицы Wave-ов.
- `harness/bin/tests/to-spec-waves.test.sh` — новый shell test текста skill-а.
- Только чтение: `harness/skills/epic-wave/step-1-preflight.md` — как Wave читает таблицу.

## Готово, когда

- [ ] Шаблон `/worfy:to-spec` содержит раздел Wave-ов с таблицей «Wave | Tickets | Why», номера Ticket-ов — через
  запятую и пробел. Shell test текста skill-а, красный до правки.
- [ ] Текст skill-а называет правило Wave: Ticket-ы одной Wave не блокируют друг друга и не делят файлы trail-а.
- [ ] Форма строки таблицы совпадает с той, что читает `harness/skills/epic-wave/step-1-preflight.md` («row N of the plan
  table»): test сверяет оба текста.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
