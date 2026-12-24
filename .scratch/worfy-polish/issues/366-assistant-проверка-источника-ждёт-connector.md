# 366 — Assistant: проверка Slack и Jira ждёт, пока появится connector, и называет причину отказа

Type: task
Status: done 2026-12-24T02:16Z
PR: #3362
Branch: worfy-polish/366
Blocked by: None — can start immediately
Source: сообщение владельца со снимком экрана, 2026-12-24 («у ассистента так и не заработали интеграции»)

Кто: агент. Глубина review — `medium`.

## Что происходит

В Settings → Assistant у Slack 29 отказов подряд, у Jira 25, причина — «the check stopped on an error; worfy’s console has its text».

Проверено на настоящем Claude Code кодом проверки, без отправки сообщения модели (2026-12-24, три раза из трёх): первый ответ `mcpServerStatus()`
приходит через 0,08 с и пуст, connector появляется в списке примерно через 1,5 с со статусом `connected`. `settledStatus`
(`src/main/vendors/claude/connector-check.ts`) ждёт только `pending`, пустой список считает готовым, и `limitOf` отказывает:
«Claude Code did not start claude.ai Slack». Проверка не срабатывает никогда.

Второе: любая другая ошибка на этом пути (список connectors, запуск, чтение контекста, запись пунктов) показана одной строкой про console.
У установленной копии console никто не видит, поэтому причину не узнать. Именно такая строка стоит у владельца: рядом может быть и вторая причина.

## Что делаем

- `askConnector` ждёт, пока в списке появится сам connector проверки и выйдет из `pending`, в пределах того же срока. Сообщение по-прежнему
  уходит, только когда connector один и tools в контексте верны; tools тоже могут появиться позже статуса.
- `listConnectors` так же не принимает пустой первый ответ за «connector-ов нет», пока срок не вышел.
- Ошибка на каждом шаге становится `CheckFailure` со своей причиной: какой шаг (список connector-ов, запуск Claude Code, чтение контекста, запись
  пунктов) и имя или код ошибки. Текст ошибки, который может нести чужие слова, адреса или имена других connector-ов, в причину не идёт.
- Строка «worfy’s console has its text» уходит из Settings: вместо неё причина и что сделать, когда это в силах человека.
- Test-ы идут в настоящем порядке событий: сначала пустой список, потом `pending`, потом `connected`, tools позже статуса.

## Готово, когда

- [x] Test: первый ответ пуст, connector появляется позже: сообщение уходит один раз; не появился за срок: отказ до модели с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-source-check.test.ts test/unit/connector-check-options.test.ts --repeats 9` exit 0 · mac - · fd4a234bea607116a0dbeecd48778381d6dd3df1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-source-check.test.ts test/unit/connector-check-options.test.ts test/unit/assistant-check-scheduler.test.ts test/unit/assistant-error-kind.test.ts test/unit/assistant-intro.test.ts --repeats 9` exit 0 · mac - · f4d7dddf09ffa0151eabb748da580e0bc47339fb
- [x] Test: tools connector-а приходят позже статуса; чужой сервер, появившийся позже, по-прежнему отказ до модели.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-source-check.test.ts test/unit/connector-check-options.test.ts --repeats 9` exit 0 · mac - · fd4a234bea607116a0dbeecd48778381d6dd3df1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-source-check.test.ts test/unit/connector-check-options.test.ts test/unit/assistant-check-scheduler.test.ts test/unit/assistant-error-kind.test.ts test/unit/assistant-intro.test.ts --repeats 9` exit 0 · mac - · f4d7dddf09ffa0151eabb748da580e0bc47339fb
- [x] Test: ошибка на каждом шаге даёт в Settings причину с названием шага, без текста ошибки и без имён других connector-ов.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-error-kind.test.ts test/unit/assistant-source-check.test.ts test/unit/assistant-check-scheduler.test.ts --repeats 9` exit 0 · mac - · fd4a234bea607116a0dbeecd48778381d6dd3df1
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-source-check.test.ts test/unit/connector-check-options.test.ts test/unit/assistant-check-scheduler.test.ts test/unit/assistant-error-kind.test.ts test/unit/assistant-intro.test.ts --repeats 9` exit 0 · mac - · f4d7dddf09ffa0151eabb748da580e0bc47339fb
- [x] `docs/features/assistant.md` говорит то же. Mutant-ы красные.
  - evidence: test-run pass · `pnpm lint` exit 0 · mac - · fd4a234bea607116a0dbeecd48778381d6dd3df1
  - evidence: test-run pass · `pnpm lint` exit 0 · mac - · f4d7dddf09ffa0151eabb748da580e0bc47339fb
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3357 · - - · 021ea5966913c7065d659a160f01d9a0519c1ba6
- [ ] (вручную) Mac Stable: «Check now» у Slack и у Jira заканчивается успехом или понятной причиной.
  - needs: mac stable

## Где в коде

- `src/main/vendors/claude/connector-check.ts`, `src/main/assistant/sources/connector-check.ts`, `src/main/assistant/schedule/scheduler.ts`


## Итог

Проверка ждёт свой connector и его tools до 10 секунд (прежний срок), а причина в Settings называет шаг и код ошибки.

**Что было и что стало.**

- `askConnector` смотрит на список серверов и на контекст снова и снова, пока Claude Code может ещё поднимать серверы: connector-а нет в списке,
  он `pending`, его read tools ещё не все в контексте, чужой сервер `pending`. Срок вышел: нет connector-а или хотя бы одного его read tool —
  отказ до модели, причина называет, скольких не хватает. С частью tools вызов мог бы ничего не найти, а успех сдвинул бы `since`.
- Чужой сервер, который подключён, ждёт входа или в неизвестном статусе, и чужой tool в контексте — отказ сразу, на каком бы взгляде они ни появились.
- `listConnectors` не считает готовым список без claude.ai connector-ов (в нём могут уже быть свои серверы человека) и подключённый connector без tools.
  Проверка передаёт имя своего connector-а, и список ждёт именно его, какие бы другие уже ни пришли.
- Claude Code, который не стартовал или не ответил за срок и ещё 5 секунд, закрывается (`beforeLimit`), причина — шаг и `ETIMEDOUT`. Стартовавший
  позже закрывается сразу, сообщение ему не уходит.
- Ошибка по пути становится `CheckFailure`: «listing the claude.ai connectors», «starting Claude Code», «reading the context of the call» или
  «recording the items», затем `failed (<код>)`. Код — поле `code`, код выхода или класс ошибки SDK, иначе имя (`error-kind.ts`); берётся только одно
  простое слово или целое число. Текст ошибки по-прежнему идёт только в console.
- Connector не подключён: причина говорит «connect it in claude.ai → Settings → Connectors». Claude Code не назвал ни одного: причина называет и сеть,
  потому что без сети, например после сна Mac, список такой же. Знакомство Assistant-а при пустом списке говорит, что не смогло прочитать
  connectors, а не что они не подключены.

**Откуда у владельца строка «the check stopped on an error».** Чтением пути источник не найден. Пустой первый список давал другую причину, свою, не эту.
Эту строку давала любая обычная ошибка: список connector-ов, старт процесса, ответы `mcpServerStatus()` и `getContextUsage()`, запись
пунктов. Единственная ошибка самого worfy на этом пути до модели — connector без адреса: `connectorCheckOptions` бросал обычный `Error`. В измерении адрес
был, так что это лишь кандидат; теперь у него своя причина до запуска Claude Code. Если вторая причина есть, следующий отказ назовёт шаг и код.

**Остаётся.**

- Старая строка про console видна, пока проверка не пройдёт ещё раз: она записана в marks. «Check now» меняет её сразу.
- Без единого connector-а список, и с ним знакомство Assistant-а, отвечает через 10 секунд, а не сразу: раньше ответ был быстрым и неверным.
- Если Claude Code завис уже после отправки сообщения, проверку по-прежнему заканчивает срок в 10 минут, а процесс живёт дальше.
- Сервер, который появился уже после отправки сообщения, проверка не видит; его tools закрывают `dontAsk` и `canUseTool`, как и раньше.

Проверка: test-ы идут по измеренному порядку на поддельных часах, 23 были красными до правки; после review 32 mutant-а, все красные; изменённые test-ы с `--repeats 9`, exit 0.
Настоящий Claude Code здесь не запускался; Orchestrator проверил на нём head первого круга с удержанным сообщением: Slack и Jira проходят ограничения через 1,4 с. gate fast не запускался: полный run делает CI.
