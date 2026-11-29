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
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 (9 FAIL before the change) · mac - · e2cd3ab583934c1043c5804e4499ed11aabdede7
- [ ] `epic-status.test.sh`: `--manual-open` печатает закрытый Ticket с непроверенным ручным пунктом и не печатает
      Ticket с `owner-check pass` и открытый Ticket; `--json` даёт те же поля — exit 0.
  - evidence: test-run pass · `bash harness/bin/tests/epic-status.test.sh` exit 0 (7 FAIL before the change) · mac - · e2cd3ab583934c1043c5804e4499ed11aabdede7
- [ ] После documents PR п. 4: `epic-status --json` по всем Epic-ам — 0 Ticket-ов `blocked` с причиной «look in …
      Stable after the next update» и влитым PR; команда и вывод (число) — в «Итог».
  - evidence: test-run pass · `node harness/bin/epic-status --json --root .scratch` blocked 13, look-in-Stable-after-update 0 · mac - · e2cd3ab583934c1043c5804e4499ed11aabdede7
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR,
      включая Windows verdict.
- [ ] «Итог» называет точный текст строки `rules-review-depth.md` для Profile-а worfy.
  - evidence: commit pass · Itog names the exact rules-review-depth.md line for the worfy profile · - - · e2cd3ab583934c1043c5804e4499ed11aabdede7

## Итог

**Сделано.**

1. **Правило.** Skill `epic-wave`, раздел 2: новый абзац «A manual item that waits only for the owner's look does
   not block the ticket» — сразу после абзаца «Where the owner-stop status is written» (test
   `epic-wave-ship-ticket.test.sh` требует, чтобы тот абзац стоял не дальше 20 строк от правила о `blocked`, поэтому
   новый абзац идёт после него, а не между ними). Ручной пункт с `needs:` на Stable copy Ticket не блокирует;
   шаги Orchestrator-а, которые готовят взгляд владельца, и пункт `failed`, у которого есть rework-Ticket, другими
   открытыми пунктами не считаются. Блокируют по-прежнему: вопрос только владельца и пункт, без которого не начать
   следующий Ticket.
2. **Список.** `harness/bin/epic-status --manual-open [--json]`: по всем Epic-ам корня Ticket-ов — пункты `[ ]` с
   ручной меткой у Ticket-ов `done`, состояние `not-verified` по `lib/evidence.cjs`. Пункт `failed` в список не
   попадает: его несёт rework-Ticket (так же, как Acceptance view не считает его ждущим проверки). Строка:
   `<epic> <NN> item <n> · needs <platform> [<copy>] · done <время> · <текст>`; `--json` —
   `{"items":[{epic, num, item, needs, text, doneAt}]}`. Заголовок раздела и ручная метка — из Profile-а
   (`tickets.done_section`, `tickets.manual_mark`), без Profile-а — значения `lib/evidence.cjs` по умолчанию плюс
   старые русские. С `--ref` или именем Epic-а — exit 2. Описание — `harness/bin/TICKETS.md`, «Evidence».
   `harness/evals/lib/coverage.json`: `lib/evidence.cjs` теперь ведёт и к `bin/epic-status` (вне следа Ticket-а,
   по правилу брифа о карте покрытия).
3. **Еженедельная Card.** `epic-wave`, раздел 5: строка отчёта Wave `Manual items waiting for the owner: <N>` (число
   строк `epic-status --manual-open`); первый отчёт недели (понедельник или первая Wave после него) создаёт одну
   Card владельцу через `create_card` MCP-сервера `worfy-canvas` (без этого tool-а — тот же текст в отчёте) со
   списком и строкой `/worfy:owner-check <epic> <NN> <item> <pass|fail> <platform> <copy> <sha|->` на каждый пункт.
   Пустой список — без Card.
4. **Разовый перевод** (отдельный commit этой же ветки, только строки заголовка Ticket-ов: `ticket done --pr`
   заменил `Status`/`Blocked reason`/`Waits` и дописал `PR:`, где его не было). `done` получили 11 Ticket-ов — PR
   каждого влит (`gh pr view`: MERGED): worfy-polish 75 (#1723), 77 (#1739); worfy-product-session 21 (#1696),
   23 (#1714), 26 (#1724), 27 (#1726), 28 (#1729), 29 (#1735), 30 (#1731), 31 (#1740), 32 (#1743). На снимке
   ретроспективы их было 16; на `origin/main` 4abd5a8d3 под эту причину подходили 11. Открытые пункты этих Ticket-ов, кроме ручных: шаги
   Orchestrator-а для взгляда владельца (CDP, тема, окно), старые строки «вручную: владелец смотрит …», которые
   повторяют ручные пункты Do → Expect, и пункты исполнителя без строки Evidence при влитом PR (снимок 29 п. 4 не
   лежит в `evidence/`; снимки 31 п. 4 и 32 п. 5 — в папке вывода test-а по самому тексту пункта). Пункты `failed`
   21 п. 7, 23 п. 10, 26 п. 6, 27 п. 9 несут rework-Ticket-ы 33–36 — все `done`.
   Остались `blocked`, хотя ждут Stable: worfy-integrations 11 (приёмка Epic-а: Jira, Linear, вход владельца в
   site-ы клиентов, пункт 12 «Владелец принял Epic» без `needs:` — это работа владельца, не взгляд),
   worfy-multi-repo-ticket 8 (владелец сам ведёт настоящий Ticket двух репозиториев), worfy-acceptance 10 (нужно
   согласие владельца на обновление Stable).
   Проверка после перевода:
   `node harness/bin/epic-status --json --root .scratch` с фильтром `state == "blocked"` и причиной
   `/look .*Stable after the next update/` → `blocked: 13 look-in-Stable-after-update: 0`.
   `node harness/bin/epic-status --manual-open --root .scratch | wc -l` → 103 пункта ждут владельца.
5. **Шаг Orchestrator-а после merge (вне репозитория).** В `rules-review-depth.md` Profile-а worfy строку 28–29
   ```
   - **Ручные пункты владельца мерж не держат:** PR вливается после зелёного `ci-ok`, пункты
     записываются в «Ждёт владельца» в `HANDOFF.md`.
   ```
   заменить на
   ```
   - **Ручные пункты владельца не держат ни merge, ни Ticket:** PR вливается после зелёного `ci-ok`, Ticket
     получает `done` после merge (skill `epic-wave`, раздел 2); ручной пункт остаётся `[ ]` до `owner-check` и
     приходит владельцу в еженедельной Card из `epic-status --manual-open` (раздел 5). В «Ждёт владельца»
     `HANDOFF.md` — одна строка с числом таких пунктов, не их список.
   ```

**Красный test до правки.** `bash harness/bin/tests/epic-status.test.sh` — 7 FAIL на `--manual-open` (флаг не
существовал: печатался весь `--json`); `bash harness/bin/tests/agents-text.test.sh` — 9 FAIL на старом тексте
`epic-wave` (passed 527, failed 9). После правки — exit 0 у обоих.

**Решено без владельца, подтверди.** Пункт `failed` в `--manual-open` не входит (Ticket говорит «состояние
`not-verified`»; Acceptance view показывает и его). Пункты исполнителя без Evidence при влитом PR Ticket не держат.
