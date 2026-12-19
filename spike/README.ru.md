# Spike worfy-accounts/01: два входа Claude Code и Codex — инструкция владельца

Spike — короткий эксперимент Ticket-а 01 Epic-а `worfy-accounts` (аккаунт на Project). Он проверяет, как Agent SDK
0.3.337 (`latest`) и 0.3.339 (`next`) ведут себя с двумя входами на одной Machine: «Personal» и «Work». Код в этой папке
выбрасывается после spike-а; остаются ответы в «Итог» тикета ([шаблон](results-template.md)).

Время владельца: **Mac — около 55 минут**, **Windows — около 55 минут** (без Keychain, плюс подготовка ПК
Orchestrator-ом). Ещё 3 минуты — повтор проверки 1 через 8 часов и больше, на каждой Machine.

## Правила

- Входит только владелец: пароль, код и браузер видит только он. Агенты не входят и не запускают эти скрипты: каждый
  скрипт отказывается работать (exit 2) без `SPIKE_OWNER_PRESENT=1`.
- Скрипты не печатают token, email и организацию: вместо них — метки «Personal» и «Work». Перед отправкой всё же
  просмотрите строки глазами.
- `~/.claude` и `~/.codex` не трогаются. Spike работает в своих папках: `~/.claude-spike-personal`,
  `~/.claude-spike-work`, `~/.codex-spike-personal`, `~/.codex-spike-work` (другие пути — переменными
  `SPIKE_CLAUDE_PERSONAL`, `SPIKE_CLAUDE_WORK`, `SPIKE_CODEX_PERSONAL`, `SPIKE_CODEX_WORK`: абсолютный путь, без `~` и
  без `/` на конце).
- Каждая проверка печатает одну строку `[spike] check … : PASS | FAIL | OBSERVED | UNKNOWN — …` и дописывает её в файл
  verdict-ов. В конце владелец присылает этот файл целиком (раздел «Что прислать»).
- Exit code: `0` — PASS или OBSERVED (поведение записано), `1` — FAIL, `2` — отказ (нет `SPIKE_OWNER_PRESENT`, неверные
  аргументы), `3` — UNKNOWN (рано или нечего сравнить).

## Перед началом (готовит Orchestrator, 3 минуты владельца)

Orchestrator делает worktree ветки `worfy-accounts/01` и ставит в нём зависимости и обе версии SDK. Папки
`spike/sdk-*/` в git не попадают; `package.json` и `pnpm-lock.yaml` не меняются.

```sh
pnpm install --frozen-lockfile
npm install --prefix spike/sdk-0.3.337 @anthropic-ai/claude-agent-sdk@0.3.337 --ignore-scripts --no-audit --no-fund
npm install --prefix spike/sdk-0.3.339 @anthropic-ai/claude-agent-sdk@0.3.339 --ignore-scripts --no-audit --no-fund
```

npm сам ставит пакет с binary Claude Code для этой платформы (`@anthropic-ai/claude-agent-sdk-darwin-arm64`,
`…-win32-x64`).

Потом Orchestrator открывает **два Terminal-а** в корне worktree. Владелец в каждом один раз пишет:

- Mac: `export SPIKE_OWNER_PRESENT=1`
- Windows (PowerShell): `$env:SPIKE_OWNER_PRESENT = '1'`

Дальше все команды — из корня worktree, в Terminal-е 1, если не сказано иначе. На Windows команды те же:
`node spike/…` понимает `/` в пути.

## Шаг 0. Папки — 1 минута

```sh
node spike/prepare.mjs
```

Успех: четыре строки папок и `[spike] prepare: PASS`. В новых папках Codex первая строка `config.toml` —
`mcp_oauth_credentials_store = "file"` (решение владельца 20).

## Шаг 1. Вход в Claude Code, два аккаунта — 4 минуты

```sh
node spike/sign-in.mjs --vendor claude --label Personal --sdk spike/sdk-0.3.337
node spike/sign-in.mjs --vendor claude --label Work --sdk spike/sdk-0.3.337
```

Каждая команда открывает Claude Code в папке аккаунта. Наберите `/login`, войдите подпиской своего аккаунта Personal
(во второй раз — Work), потом `/exit`. Успех: `[spike] sign-in claude Personal: PASS — exit 0`. Прислать: ничего, строка
уже в файле verdict-ов.

## Keychain: формула имени записи (только Mac) — 1 минута

```sh
node spike/check-keychain.mjs --sdk spike/sdk-0.3.337
```

Скрипт считает имя записи Keychain по строке пути (`Claude Code-credentials-` и первые 8 hex SHA-256 строки) и ищет её
командой `security find-generic-password -s <имя>` — без `-g` и `-w`: секрет не читается, окно пароля не появляется.

- Успех (PASS): для обеих папок запись найдена (exit 0), та же строка с `/` на конце — другая запись, её нет (exit 44).
- Провал (FAIL): запись не найдена — формула в этой версии другая. Тогда откройте Keychain Access, найдите
  `Claude Code-credentials` и скажите Orchestrator-у, сколько там записей и какие у них суффиксы (8 символов после
  `credentials-`). Суффикс — не секрет.
- Windows: тот же скрипт проверяет только, что в каждой папке есть файл `.credentials.json` (файл не открывается).

## Проверки 1–6 — по разу на каждую версию SDK

Сначала все разделы ниже с `--sdk spike/sdk-0.3.337`, потом все ещё раз с `--sdk spike/sdk-0.3.339`. Если с 0.3.339
проверка 4 скажет «not signed in» — у этой версии другое место входа: повторите шаг 1 и Keychain с `sdk-0.3.339` и
скажите об этом Orchestrator-у (это само по себе ответ spike-а).

Каждая проверка шлёт 1–3 коротких сообщения модели haiku в каждой папке, без tool-ов: расход подписки мал.

### Проверка 4. `accountInfo()` до первого сообщения — 1 минута

```sh
node spike/check-4-account-first.mjs --sdk spike/sdk-0.3.337
```

Процесс без единого сообщения спрашивает, кто вошёл, — так worfy спрашивает в Settings → Vendors.
PASS: обе папки ответили за 30 секунд, вход есть, аккаунты разные; в строке — план и время ответа в ms. FAIL: папка не
ответила или оба входа — один аккаунт (тогда повторите шаг 1 для Work).

### Проверка 1. Оба входа живут одновременно и обновляются сами — 2 минуты сейчас, 1 минута через 8 часов

```sh
node spike/check-1-both-live.mjs --sdk spike/sdk-0.3.337
```

Обе папки одновременно отвечают на одно сообщение. PASS: «Personal and Work answered at the same time as two
accounts». Скрипт запоминает время и дату записи входа (дату записи Keychain на Mac, время файла на Windows) — не сам
вход.

**Через 8 часов и больше** (например, утром), не входя заново:

```sh
node spike/check-1-both-live.mjs --sdk spike/sdk-0.3.337 --again
```

PASS: оба ответили и обе записи входа переписаны — Claude Code сам обновил token. OBSERVED: ответили, но запись не
менялась (token живёт дольше перерыва). UNKNOWN: прошло меньше 8 часов.

### Проверка 2. `resume` в своей папке — 2 минуты

```sh
node spike/check-2-resume.mjs --sdk spike/sdk-0.3.337
```

В каждой папке Session запоминает случайное слово, закрывается, новый процесс продолжает её (`resume`) и называет слово.
PASS: слово названо в обеих папках. Строка «for the record» — что будет, если продолжить Session Personal в папке Work;
она в PASS не входит, её тоже прислать.

### Проверки 3 и 5. Вход внутри папки сменили; `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` — 8 минут

```sh
node spike/check-3-5-login-switch.mjs --sdk spike/sdk-0.3.337
```

Нужны оба Terminal-а.

1. Скрипт запускает в папке Work две Session-и: A — без переменной (проверка 3), B — с
   `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG=1` (проверка 5; worfy её не ставит — решение владельца 16, мы узнаём цену). Обе
   остаются открытыми.
2. Скрипт печатает команду и ждёт Enter. В **Terminal-е 2** выполните её
   (`node spike/sign-in.mjs --vendor claude --label Work --sdk spike/sdk-0.3.337`), наберите `/login` и войдите
   аккаунтом **Personal** — да, Personal в папке Work. `/exit`, затем Enter в Terminal-е 1.
3. Скрипт смотрит, что делают A и B: что говорит `accountInfo()` идущего процесса, чем кончается следующее сообщение
   (continued — продолжила, error — ошибка с текстом, hang — 120 секунд тишины) и чем кончается `resume`.
4. Скрипт снова ждёт Enter: в Terminal-е 2 та же команда, `/login`, теперь аккаунтом **Work**. Скрипт проверит, что папка
   Work снова Work.

Итог — две строки OBSERVED: `check 3` и `check 5`. Это не «плохо» и не «хорошо»: записывается поведение. UNKNOWN —
вход не сменился, ничего не увидели. Если в конце напечатано `WARNING`, папка Work осталась под чужим входом: войдите
аккаунтом Work ещё раз до следующей проверки.

### Проверка 6. Harness из marketplace во второй папке — 4 минуты (с 0.3.339 — 2)

```sh
node spike/check-6-harness.mjs --sdk spike/sdk-0.3.337
```

Claude Code этой версии в папке Work выполняет `plugin marketplace add IDSAD-XL/worfy` и
`plugin install worfy@worfy-harness --scope user` (как ручная установка из `docs/features/harness.md`). Потом скрипт
смотрит, видны ли команды `worfy:` в папке Work и не видны ли в Personal, и проходит одно сообщение с Harness-ом.
Со второй версией SDK добавьте `--skip-install`: Harness уже стоит.

PASS: в Work есть команды `worfy:` и plugin `worfy` в сообщении init, сообщение прошло; в Personal команд `worfy:` нет.
В строке — какие hook-и отработали (только вид и exit code). FAIL: exit code команды установки не 0 или команд нет.

## Проверка 7. Codex: две `CODEX_HOME` и свой вход в MCP-сервер в каждой — 9 минут, один раз на Machine

Codex — та версия, что закреплена в worfy (`@openai/codex` в `package.json`); от версии SDK проверка не зависит.
Нужен MCP-сервер с входом через OAuth, которым вы пользуетесь; имя и URL Orchestrator подскажет перед началом. Ниже
`<server>` — имя, `<url>` — его адрес.

```sh
node spike/sign-in.mjs --vendor codex --label Personal
node spike/sign-in.mjs --vendor codex --label Work
node spike/sign-in.mjs --vendor codex --label Personal -- mcp add <server> --url <url>
node spike/sign-in.mjs --vendor codex --label Work -- mcp add <server> --url <url>
node spike/sign-in.mjs --vendor codex --label Personal -- mcp login <server>
node spike/check-7-codex.mjs --server <server>
```

Первые две команды — вход ChatGPT аккаунтами Personal и Work (Codex откроет браузер). Пятая — вход в MCP-сервер
**только** в папке Personal. Последняя запускает по `codex app-server` в каждой папке одновременно и спрашивает
`account/read` и `mcpServerStatus/list`.

PASS: два разных аккаунта ChatGPT, сервер вошёл (`oAuth`) в Personal и не вошёл (`notLoggedIn`) в Work; в строке
видно, стоит ли в обеих папках `mcp_oauth_credentials_store = "file"`. FAIL: вход в MCP один на обе папки или один
аккаунт ChatGPT в обеих.

## Windows — что иначе

- Orchestrator готовит worktree на ПК через мост: те же три команды установки, Terminal — PowerShell.
- `$env:SPIKE_OWNER_PRESENT = '1'` в обоих Terminal-ах.
- Keychain нет: `check-keychain.mjs` проверяет файл `.credentials.json` в папке (1 минута).
- Проверка 1 сравнивает время файла `.credentials.json`, а не дату записи Keychain.
- Всё остальное — те же команды в том же порядке.

## Что прислать

В конце — файл verdict-ов целиком: в нём только метки, PASS/FAIL/OBSERVED/UNKNOWN и exit code-ы.

- Mac: `cat "$TMPDIR/worfy-spike-verdicts.txt"`
- Windows: `Get-Content "$env:TEMP\worfy-spike-verdicts.txt"`

Плюс словами: ответ на FAIL Keychain (если был) и всё странное, что вы видели в окне входа. Email и названия
организаций не присылать.

## После spike-а

Папки `~/.claude-spike-*` и `~/.codex-spike-*` остаются; удалить их или оставить как будущий аккаунт Work — решение
владельца. Вход в `~/.claude` и `~/.codex` spike не трогал.
