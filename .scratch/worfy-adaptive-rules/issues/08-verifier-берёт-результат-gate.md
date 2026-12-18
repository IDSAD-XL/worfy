# 08: Verifier не повторяет команду, которую gate уже подтвердил для того же дерева

Type: task
Status: open
Blocked by: 02, 12
Source: [spec.md](../spec.md), «Таблица решений», C3 («повторные запуски одной команды убрать через кэш gate; Verifier
не ослаблять»)

Кто: агент. Глубина review — `high` (проверка, на которой держится gate Wave).

## Что происходит

Номера строк — по main `7d0ffa795`; линза «implementer's report» после Ticket-а 02 лежит в
`harness/skills/ship-ticket/reviewer-lens-implementer-report.md`.

- Линза велит: «Every `exit_code` in `commands`. Run the command yourself and compare» (`harness/agents/reviewer.md:224-225`).
  Verifier ещё и гоняет gate fast (`harness/skills/epic-wave/step-3-verification-gate.md:41`). Один и тот же набор
  test-ов идёт дважды: gate отвечает из кэша по содержимому, а команда из отчёта — заново.
- Как читать коды gate (0 / 2 / 3 / 127 / 129+), Verifier-у объясняет абзац `step-3-verification-gate.md:91-104`.
- После Ticket-а 12 есть `${CLAUDE_PLUGIN_ROOT}/bin/verify --json`: исход, шаги, кэш, прогон и совпадение с текущим
  деревом.

## Что делаем

1. **Доверенный результат.** Команду из `commands` отчёта Verifier не повторяет, если `bin/verify --json` в его
   дереве даёт `outcome: "green"`, `current: true`, и среди `steps` или `cached` есть шаг с тем же скриптом. Тогда в
   ответе: `<command> — from gate run <run>, not run again`. Самоотчёт Implementer-а подтверждением не считается
   никогда: доверие — только вердикту gate для того же отпечатка дерева.
2. **Что Verifier делает всегда:** команды, которых gate не покрывает; опровержение самого сильного утверждения;
   строки Evidence (`ref`, `sha`, `needs`); повтор mutant-а; пункты «Готово, когда». Ни одна из этих проверок не
   уходит.
3. **Счёт.** Строка ответа Verifier-а: `commands: <claimed> claimed, <from gate> from gate, <run again> run again`.
   Так отчёт Wave видит, сколько запусков убрано.
4. **Коды gate в `step-3-verification-gate.md`** (`:91-104`) заменяет чтение `bin/verify --json`: `green` только с
   `current: true`; `interrupted`, `stale`, `unverified`, `none` — не зелёный. Коды выхода остаются одной строкой для
   случая, когда `bin/verify` нет (старая копия плагина).
5. **Contract test-ы**: `agents-text.test.sh` — правило доверия и счёт; `epic-wave-ship-ticket.test.sh` — абзац gate
   (`:283` и соседние проверки) под новый текст.

## Готово, когда

- [ ] Shell test `agents-text.test.sh`: линза разрешает не повторять команду только при `outcome: "green"`,
      `current: true` и шаге с тем же скриптом; самоотчёт подтверждением не назван.
- [ ] Shell test: список «всегда» (пункт 2) — по фразе на каждую проверку.
- [ ] Shell test: формат ответа Verifier-а несёт строку `commands: … claimed, … from gate, … run again`.
- [ ] Shell test `epic-wave-ship-ticket.test.sh`: gate Wave читает `bin/verify --json`; `interrupted` и `stale` —
      не зелёный.
- [ ] Mutant: убрать условие `current: true` — test красный.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh` — критерии 1–5.
- Брифу — оба shell test-а выше, `harness/bin/tests/verify.test.sh` (Ticket 12), `harness/bin/tests/skill-blocks.test.sh`.

## Где в коде

- `harness/skills/ship-ticket/reviewer-lens-implementer-report.md` — «Every `exit_code` in `commands`»
- `harness/skills/epic-wave/step-3-verification-gate.md` — запуск gate (`:41`), коды (`:91-104`)
- `harness/bin/tests/agents-text.test.sh`
- `harness/bin/tests/epic-wave-ship-ticket.test.sh`
