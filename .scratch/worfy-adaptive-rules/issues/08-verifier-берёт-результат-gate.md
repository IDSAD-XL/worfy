# 08: Verifier не повторяет команду, которую gate уже подтвердил для того же дерева

Type: task
Status: done 2026-12-19T05:44Z
PR: #3173
Branch: worfy-adaptive-rules/08
Blocked by: 12, 18
Source: [spec.md](../spec.md), «Таблица решений», C3 («повторные запуски одной команды убрать через кэш gate; Verifier
не ослаблять»)

Кто: агент. Глубина review — `high` (проверка, на которой держится gate Wave).

## Что происходит

Номера строк — по main `fb7ebdb80`. Линза «implementer's report» — раздел `### Lens: implementer's report`
в `harness/agents/reviewer.md` (`:219-279`): Ticket 18 отклонил разбиение Reviewer-а на файлы линз (`stop: c1`), и
правки этого Ticket-а идут в `reviewer.md`.

- Линза велит: «Every `exit_code` in `commands`. Run the command yourself and compare» (`harness/agents/reviewer.md:225-226`).
  Verifier ещё и гоняет gate fast (`harness/skills/epic-wave/step-3-verification-gate.md:44`). Один и тот же набор
  test-ов идёт дважды: gate отвечает из кэша по содержимому, а команда из отчёта — заново.
- Как читать коды gate (0 / 2 / 3 / 127 / 129+), Verifier-у объясняет абзац `step-3-verification-gate.md:94-105`.
- Ticket 12 влит: есть `${CLAUDE_PLUGIN_ROOT}/bin/verify --json`: исход, шаги, кэш, прогон и совпадение с текущим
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
4. **Коды gate в `step-3-verification-gate.md`** (`:94-105`) заменяет чтение `bin/verify --json`: `green` только с
   `current: true`; `interrupted`, `stale`, `unverified`, `none` — не зелёный. Коды выхода остаются одной строкой для
   случая, когда `bin/verify` нет (старая копия плагина).
5. **Contract test-ы**: `agents-text.test.sh` — правило доверия и счёт; `epic-wave-ship-ticket.test.sh` — абзац gate
   (`epic-wave-ship-ticket.test.sh:309-312` и соседние проверки) под новый текст.

## Готово, когда

- [ ] Shell test `agents-text.test.sh`: линза «implementer's report» в `harness/agents/reviewer.md` разрешает не повторять команду только при `outcome: "green"`,
      `current: true` и шаге с тем же скриптом; самоотчёт подтверждением не назван.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · a6e2ce50a9de27480fa1ddd360ece41bfcbaa4b7
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · a2a261b021e8a0232a4be91fd869d45a1cd2c1b7
- [ ] Shell test: список «всегда» (пункт 2) — по фразе на каждую проверку.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · a6e2ce50a9de27480fa1ddd360ece41bfcbaa4b7
- [ ] Shell test: формат ответа Verifier-а несёт строку `commands: … claimed, … from gate, … run again`.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · a6e2ce50a9de27480fa1ddd360ece41bfcbaa4b7
- [ ] Shell test `epic-wave-ship-ticket.test.sh`: gate Wave читает `bin/verify --json`; `interrupted` и `stale` —
      не зелёный.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · a6e2ce50a9de27480fa1ddd360ece41bfcbaa4b7
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · a2a261b021e8a0232a4be91fd869d45a1cd2c1b7
- [ ] Mutant: убрать условие `current: true` — test красный.
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 1 on a harness copy without the current true condition · mac - · a6e2ce50a9de27480fa1ddd360ece41bfcbaa4b7
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` and `epic-wave-ship-ticket.test.sh` exit 1 on harness copies without the current true condition · mac - · a2a261b021e8a0232a4be91fd869d45a1cd2c1b7
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · ci-ok and lint-typecheck success on head dbe6dc2 of #3173 · linux - · dbe6dc2e25f73263cce387952a27a272903bf944

## Тесты

- `harness/bin/tests/agents-text.test.sh`, `harness/bin/tests/epic-wave-ship-ticket.test.sh` — критерии 1–5.
- Брифу — оба shell test-а выше, `harness/bin/tests/verify.test.sh` (Ticket 12), `harness/bin/tests/skill-blocks.test.sh`.

## Где в коде

- `harness/agents/reviewer.md` — линза «implementer's report», пункт «Every `exit_code` in `commands`» (`:225-226`),
  формат ответа (`:198-210`)
- `harness/skills/epic-wave/step-3-verification-gate.md` — запуск gate (`:44`), коды (`:94-105`)
- `harness/bin/tests/agents-text.test.sh`
- `harness/bin/tests/epic-wave-ship-ticket.test.sh`
