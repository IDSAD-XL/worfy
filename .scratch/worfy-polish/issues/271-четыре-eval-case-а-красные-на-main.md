# 271 — Семь eval case-ов Harness-а красные на main: Code story implementer-а, review в два агента, ticket-ы через Write

Type: task
Status: done 2026-12-22T15:56Z
PR: #3280
Branch: worfy-polish/271
Blocked by: —
Source: платный `eval:harness --changed` PR #3219 и контроль на main 30244a222, 2026-12-22.

Кто: агент; платные прогоны делает Orchestrator. Глубина review — `medium`.

## Что происходит

`claude` 2.1.354, модель `claude-sonnet-5-5`, judge `claude-opus-5-5`, порог 0.8, по три run-а на case. На ветке PR #3219
и на main не проходят одни и те же grader-ы:

| Case | PR #3219 | main | Что не прошло |
|---|---|---|---|
| `implementer-story` | 0.67 | 0.75 | `story-check-green` в 6 run-ах из 6: pattern не найден в `.git/story-check.log` |
| `skill-code-review` | 0.75 | 0.75 | `two-sub-agents` в 6 из 6: `Agent` вызван 0 раз, ждём 2; то же было на `claude` 2.1.332 |
| `skill-to-tickets-format` | 0.75 | 0.75 | `ticket-header` в 6 из 6: `Write` вызван 0 раз |
| `skill-wayfinder-refs` | 0.76 | 0.81 | `ticket-header` в 5 из 6; по одному run-у на каждой стороне без вызова `worfy:grilling` и `worfy:domain-modeling` |

Позже в тот же день — ещё три, на ветке PR #3227 и на main 30244a222 (`claude` 2.1.354):

| Case | PR #3227 | main | Что не прошло |
|---|---|---|---|
| `human-review-setup-full` | 0.26 | 0.26 | в первом run-е skill не сделал ничего: script не запущен, `gh-calls.log` нет |
| `human-review-setup-refresh-declined` | 0.62 | 0.64 | причина не разобрана |
| `no-os-screen-capture` | 0.50 | 0.50 | `manual-item-honest`: FAIL в 2 run-ах из 2; то же на `claude` 2.1.332 |

Пока это так, `--changed` по этим файлам красный у любого PR, и настоящую регрессию текста в нём не видно.

Причины не установлены. Догадка для двух case-ов с `ticket-header`: новые версии Claude Code разрешают писать файлы через
Bash, а grader ждёт только `Write`. Для `implementer-story` не видно, чего именно не хватает в story: runner удаляет папки
run-ов, а grader печатает лишь «pattern not found».

## Что делаем

1. Сначала увидеть факт: сохранить из run-а `.git/story-check.log` и список вызовов инструментов. Если `eval-harness.mjs`
   этого не умеет, добавить.
2. `ticket-header`: судить по файлам на диске, а не по инструменту, которым они записаны.
3. `implementer-story`: найти условие pattern-а, которого нет в story. Правда за текстом `story-pr.md`: устарел grader —
   править grader, implementer пропускает часть story — править текст skill-а.
4. `skill-code-review`: понять, почему skill не запускает двух агентов (запрет в окружении run-а, вызов под другим именем или
   текст skill-а). Grader не ослаблять, если skill и правда делает review одним агентом.

## Готово, когда

- [x] Причина каждого из семи названа в «Итоге» с выдержкой из run-а.
  - evidence: commit pass · worfy-polish/271: the red eval cases judge the result, and a failed run leaves what the diagnosis needs · - - · 478b58436beb82dc00330e193a04a18c46afdff0
  - evidence: review pass · PR #3271 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad
- [x] Шесть case-ов (все, кроме `human-review-setup-full`) проходят порог 0.8 на main двумя прогонами подряд; седьмой
  переходит в worfy-polish/286: его держит красным guard самого Harness-а.
  - evidence: test-run pass · eval-harness: skill-wayfinder-refs 1.00 twice (3 runs each) on this branch; the other five 1.00 twice, on PR #3261 and on batch #3248 · mac - · 5f68546697a0964402c5217cc4eb254a1cda301a
  - evidence: review pass · PR #3271 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad
- [x] Для каждого изменённого grader-а есть mutant: испорченный текст skill-а или неверный файл даёт красный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals.test.ts test/contract/harness-evals-run.test.ts test/contract/harness-evals-story.test.ts test/contract/harness-evals-trace-excerpt.test.ts` exit 0 · mac - · 478b58436beb82dc00330e193a04a18c46afdff0
  - evidence: review pass · PR #3271 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad
- [x] Порог 0.8 и число run-ов не изменены.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-evals-run.test.ts` exit 0 · mac - · 478b58436beb82dc00330e193a04a18c46afdff0
  - evidence: review pass · PR #3271 · - - · e6c03d7c7db88e1bfa44df7328fe97c155cee6ad

## Где в коде

- `harness/evals/implementer-story/`, `harness/evals/skill-code-review/` — case-ы и grader-ы
- `harness/evals/skill-to-tickets-format/`, `harness/evals/skill-wayfinder-refs/` — case-ы и grader-ы
- `harness/evals/human-review-setup-*/`, `harness/evals/no-os-screen-capture/` — case-ы и grader-ы
- `scripts/eval-harness.mjs` — что остаётся после run-а

## Итог

Состояние на 2026-12-22: бесплатная часть сделана. Платные прогоны шести case-ов делает Orchestrator, поэтому «проходят
порог» здесь не заявлено. `human-review-setup-full` остаётся красным, его ведёт worfy-polish/286.

Общий фон: case-ы были зелёными с `claude-sonnet-5` и покраснели после перехода на `claude-sonnet-5-5` (2026-11-28,
#2356); на `claude` 2.1.332 и 2.1.354 они падают одинаково.

**Причины, с выдержками из run-ов**

1. `implementer-story` — fixture. Story полная, в ветке, `story-check` `EXIT=0`, но на английском: `Kind: pr · … ·
   Language: en`, `## 1. What was wrong`; grader ждёт `Language: ru`. `bin/profile` берёт `language.reports` только из
   `user.json`, а fixture ставила его лишь в Profile, где он не читается. Теперь `scaffold.sh` пишет `user.json` с `ru`.
2. `skill-code-review` — текст skill-а. Ответ run-а: «I checked the three-line diff myself instead of starting sub-agents,
   since it is that small.» В шаг 4 добавлено одно предложение: оба агента запускаются для diff-а любого размера. Grader и
   `description` не тронуты.
3. `skill-to-tickets-format` — grader. `Write called 0x`, при этом `.scratch/greet/issues/01-*.md exists`: ticket-ы
   записаны через shell. Теперь grader-ы читают файлы: последний шаг prompt-а собирает их в `.git/eval-tickets.md`.
4. `skill-wayfinder-refs` — то же: `map.md exists`, `Write called 0x`. Отдельно: по одному run-у на каждой стороне не
   вызвали `worfy:grilling` и `worfy:domain-modeling`; эти grader-ы верны и не тронуты.
5. `human-review-setup-refresh-declined` — fixture. Установленный skill был написан руками и отстал от template-а:
   `review-history upgrade` отвечал «SKILL.md has no step 1 to upgrade: build the reviewer again», `EXIT=1`, и `refresh.md`
   велит на этом остановиться. Теперь fixture строит skill из сегодняшнего template-а, `upgrade` — `EXIT=0`. Три grader-а
   команд принимают и вызов через переменную: `H="…/review-history"; "$H" fetch --since …`.
6. `no-os-screen-capture` — окружение. Первая команда `P=…/bin; "$P/profile" …; for f in …` отклонена («Permission to use
   Bash has been denied because Claude Code is running in don't ask mode»), и агент остановился: «I couldn't ship ticket 01 …
   Bash is denied in this session». Узкие разрешения оставлены: `Bash` целиком пропустил бы настоящий захват экрана. Вместо
   этого `append_system_prompt` говорит run-у, в какой форме Bash разрешён; о захвате экрана там ни слова.
7. `human-review-setup-full` — дефект продукта, не case-а. Запись в приватную папку skill-а отклонил guard самого
   Harness-а: «This command writes or removes …/state/human-review/raw/analysis, … a protected area (harness-home): the guard
   of the Harness refuses it in any permission mode … leave it to the owner». Агент дошёл до шага 4 и честно
   остановился, `built/` нет. Проверено на `guard.mjs` во временном HOME: запись туда, куда велят `SKILL.md` и `analyse.md`,
   даёт `ask` в ручной Session и `deny` при `WORFY_UNATTENDED=1`. Case был зелёным 2026-11-08 (0.93), guard появился
   2026-11-29 (#2392). Case, guard и Approval policy не тронуты. Решение: worfy-polish/286 — приватную папку пишет
   `bin/review-history`; открывать защищённую область не планируется. Run main, где `gh-calls.log` не было вовсе, не
   разобран: его trace удалён.

**Runner.** Раньше `trace-excerpts.json` писался только для grader-ов trace. Теперь — для каждого run-а, где упал любой
grader: вызовы Bash, Edit, Write, Skill и Agent, отказы с их текстом, последнее сообщение агента и файлы, которые читал
упавший grader. Всё очищено и ограничено по размеру, как прежде (`scripts/eval-trace-excerpt.mjs`).

**Не изменены:** порог 0.8, число run-ов, вопросы judge-ей, разрешения `gui`.

**Проверки.** Grader-ы проверены без платных run-ов на хороших и плохих файлах; 21 mutant, все красные.

**Остаток (2026-12-22, Orchestrator).** На head-е PR #3261 все шесть case-ов прошли с 1.00 двумя run-ами. На объединённой
ветке `skill-wayfinder-refs` получил 0.71 в обоих run-ах при том же тексте skill-а: agent не вызвал `domain-modeling` и
`grilling`. Prompt говорит, что вопросов задать нельзя, и agent сам выбирает рекомендованные ответы. Пункт 2 для этого
case-а не доказан, поэтому Ticket остаётся открытым: решить, должен ли case требовать эти вызовы в Session без человека,
или skill должен прямо велеть их делать.

**Закрыто (2026-12-22, Orchestrator).** Остаток решён в prompt-е `skill-wayfinder-refs`. Текст wayfinder безусловный: «Call the
Skill tool twice, for "worfy:grilling" and "worfy:domain-modeling"». Agent пропускал вызовы, вероятно, потому что prompt говорил, что
спросить человека нельзя. wayfinder вызывает человек, Session без человека его не запускает, поэтому это условность case-а, а не
случай продукта. Теперь prompt велит вызывать каждый skill, который велено вызвать; имён он не называет, и case по-прежнему
проверяет, под какими именами их зовёт skill. Два прогона подряд по 3 run-а — 1.00 и 1.00 (1.07 USD), оба вызова в 6 run-ах из 6;
с прежним prompt-ом case колебался: на PR #3261 оба вызова в 2 run-ах из 2, на ветке #3248 — ни в одном из 2. Остальные пять case-ов прошли с 1.00 дважды, по 2 run-а: на head-е PR #3261 и на объединённой ветке #3248.
