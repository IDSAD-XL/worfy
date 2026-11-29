# 08: Ticket не ждёт «взгляда в Stable» — ручной пункт ждёт еженедельной Card владельца

Type: task
Status: claimed 2026-11-29T05:22Z
Blocked by: —
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 6; «Откуда», «Ожидание владельца»; «Ticket-ы», 08

Кто: агент. Глубина ревью — `low`. Платформенный PR (скрипт Harness `epic-status`): Windows verdict до merge.

## Что сделать

24 Ticket-а `blocked`, 23 из них ждут владельца, медиана 19 дней; 16 — «owner's look in Mac Stable after the next
update»: код влит, ждёт только взгляд. Правило `rules-review-depth.md` Profile-а уже говорит «ручные пункты владельца
merge не держат»; держат они Ticket — по практике Orchestrator-а.

1. **Правило.** Skill `epic-wave`, раздел 2, абзац «A ticket stopped for the owner's answer is `blocked` at once»
   (`:375-388`): ручной пункт, который ждёт только взгляда владельца в Stable copy после обновления (`needs: mac
   stable`, `windows stable` и пункт без других открытых пунктов), Ticket не блокирует. Ticket получает `done` после
   merge, как любой другой; пункт остаётся `[ ]` до `owner-check`; отчёт Wave (раздел 5) считает такие пункты.
   Блокирует по-прежнему: вопрос, который решает только владелец (деньги, удаление данных, необратимый шаг), и пункт,
   без которого следующий Ticket не может начаться.
2. **Список для еженедельной Card.** `harness/bin/epic-status --manual-open [--json]`: закрытые Ticket-ы всех Epic-ов
   проекта с непроверенными ручными пунктами (состояние `not-verified` по `lib/evidence.cjs`) — Epic, NN, номер пункта,
   `needs`, текст пункта, дата `done`; сортировка по Epic. Вид Acceptance (worfy-acceptance) уже показывает те же пункты;
   команда нужна Orchestrator-у для Card.
3. **Еженедельная сессия.** `epic-wave`, раздел 5: раз в неделю (понедельник, первый отчёт Wave недели) Orchestrator
   создаёт Card владельцу со списком п. 2 и строками `/worfy:owner-check <epic> <NN> <item> <pass|fail> …` для
   каждого пункта; Fail открывает rework-Ticket по skill-у `owner-check`, как сейчас.
4. **Разовый перевод.** Ticket-ы, которые сейчас `blocked` с причиной «look in Mac Stable after the next update» и
   влитым PR (16 на снимке ретроспективы; перечень — `epic-status --json` по всем Epic-ам), — `ticket done <epic> <NN>
   --pr <N>` одним documents PR; ручные пункты остаются открытыми. Ticket, у которого кроме взгляда есть другой
   открытый пункт, остаётся `blocked`; причина — в «Итог».
5. Profile worfy (вне репозитория; Orchestrator после merge): строка `rules-review-depth.md` — «ручные пункты владельца
   не держат ни merge, ни Ticket»; точный текст — в «Итог».

## Где в коде

- `harness/skills/epic-wave/SKILL.md` (раздел 2 `:375-388`, раздел 5 `:1951`)
- `harness/bin/epic-status`, `harness/bin/tests/epic-status.test.sh`, `harness/lib/evidence.cjs` (только читать)
- `harness/bin/TICKETS.md` (описание флага `--manual-open`)
- `harness/bin/tests/agents-text.test.sh`
- `.scratch/<epic>/issues/*.md` — только строки `Status:` Ticket-ов п. 4 (documents PR)
- Вне репозитория (Orchestrator после merge): `rules-review-depth.md` Profile-а worfy

## Готово, когда

- [ ] `agents-text.test.sh`: `epic-wave` говорит, что ручной пункт «после обновления Stable» Ticket не блокирует, и
      называет еженедельную Card — красный на старом тексте, exit 0 после.
- [ ] `epic-status.test.sh`: `--manual-open` печатает закрытый Ticket с непроверенным ручным пунктом и не печатает
      Ticket с `owner-check pass` и открытый Ticket; `--json` даёт те же поля — exit 0.
- [ ] После documents PR п. 4: `epic-status --json` по всем Epic-ам — 0 Ticket-ов `blocked` с причиной «look in …
      Stable after the next update» и влитым PR; команда и вывод (число) — в «Итог».
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.
- [ ] «Итог» называет точный текст строки `rules-review-depth.md` для Profile-а worfy.

## Итог
