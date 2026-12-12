# Code story — worfy-harness-standalone 09: Раздел «Harness без приложения» в описании Harness (en, ru)

Kind: pr · Epic: worfy-harness-standalone · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

`docs/features/harness.md` описывал только установку из приложения. Команды Ticket-ов 01, 07 и 08 — установка через
manifest в корне, `machine-check`, `qmd-install` — нигде в описании Harness не были собраны в один путь для человека без
приложения. Русская страница при этом несла `same-pr`, хотя в ней не было трёх правок английской.

- Требование: [Что происходит](../issues/09-раздел-harness-без-приложения.md#что-происходит)

## 2. Установка и где лежит копия plugin-а

Code: `docs/features/harness.md:345-357` · key lines: 348, 349, 355, 356

````markdown
**Install.** With Claude Code 2.1.332 or newer, two commands:

```
claude plugin marketplace add IDSAD-XL/worfy
claude plugin install worfy@worfy-harness --scope user
```

The first adds the marketplace `worfy-harness` from the root of the repository, the second installs its plugin `worfy`
for the user. The version is the SHA of the commit, its first 12 characters; `claude plugin list --json` shows it on the
entry `worfy@worfy-harness`. Claude Code copies only the folder `harness/` into its plugin cache. The scripts are in
`bin/` of that copy: a skill names the copy `${CLAUDE_PLUGIN_ROOT}`, and in a terminal its folder is the `installPath` of
`worfy@worfy-harness` in `plugins/installed_plugins.json` of the Claude Code folder (`~/.claude` by default). The
commands below write that folder as `<plugin>`.
````

- Что делает: даёт две команды установки слово в слово, как в ADR-0122 и в `test/contract/harness-github-marketplace.test.ts`
  (`marketplace add`, `install … --scope user`), и говорит, где искать скрипты: без приложения копия лежит в кеше Claude
  Code, а не в PATH.
- Почему здесь: Ticket называет `docs/features/harness.md` в «Где в коде»; место папки — как её находит скрипт CI job-а
  (`installPath` в `plugins/installed_plugins.json`, `harness/bin/tests/fixtures/standalone-project/check.sh`).
- Без него: команды `machine-check` и `qmd-install` ниже некуда было бы подставить: путь к скрипту человек без
  приложения не знает.
- Требование: [Что строить, п. 1](../issues/09-раздел-harness-без-приложения.md#что-строить)
- Риски и пробелы test-ов: установка с GitHub по сети (`IDSAD-XL/worfy`) не проверена ни одним test-ом — её проверяет
  приёмка владельца, Ticket 10. Совпадение команд страницы с кодом держит только сверка в «Итог»: test-а, который
  сравнивал бы текст страницы с кодом, нет.

## 3. Проверка машины

Code: `docs/features/harness.md:359-368` · key lines: 359, 362, 364, 366

```markdown
**Check the machine.** `node "<plugin>/bin/machine-check"` checks what the Harness needs, in the order of the [First
run](onboarding.md) screen: Claude Code in the terminal (2.1.332 or newer), git, Git Bash (on Windows only), gh, node (22
or newer), jq and the GitHub accounts gh is signed in to. Each row is `<status> <title>: <detail>`, with the status `ok`,
`warn`, `fail` or `unknown`; under a row that is not `ok` come a hint and, when there is one,
`run: <command>`. The last line is
`Ready: nothing is missing.` or `Not ready: …`. The script only reads: each tool runs with `--version`, gh also with
`auth status`, and nothing is installed or signed in. Exit 0 is ready, 1 not ready (a row failed or could not be
checked), 2 a wrong argument. The rows and their texts are those of First run, with two differences: a missing tool is
`not found on the PATH` of the shell the script runs in, and a missing or old Claude Code fails the row, because the
Harness without the app runs on the terminal's `claude`.
```

- Что делает: описывает вызов, формат строк, последнюю строку и exit code-ы скрипта так, как их печатает
  `harness/bin/machine-check` (порог 2.1.332 и node 22 — его константы).
- Почему здесь: п. 1 Ticket-а называет `machine-check` среди частей раздела.
- Без него: человек узнавал бы о нехватке node, gh или Git Bash по ошибкам агентов.
- Требование: [Что строить, п. 1](../issues/09-раздел-harness-без-приложения.md#что-строить)
- Риски и пробелы test-ов: правка текстов строк в скрипте не роняет ни один test этой страницы; расхождение найдёт
  только линза `documentation` или аудит.

## 4. qmd только с ответом пользователя

Code: `docs/features/harness.md:370-383` · key lines: 372, 373, 377, 378, 379

```markdown
**qmd, only with the user's answer.** qmd is the local search over the documents of the Projects. Without it the Harness
works, and its search goes through grep. `node "<plugin>/bin/qmd-install"` with no option installs nothing: it prints the
pinned version (`npm install -g @tobilu/qmd@2.8.3`, which needs node 22.14 or newer), the models with the size of each and
in all, the folder they go to and the three answers, and exits 3. The answer is an option:

| Answer | What it does |
|---|---|
| `--yes [<profile>...]` | Installs qmd unless one is there, downloads the models with `qmd pull`, writes `downloaded` into the answer file `qmd-models` of the Harness home, then adds the collections of each Profile named |
| `--yes --no-models [<profile>...]` | Installs qmd without the models: the answer `skipped`, search by words only, and the MCP server `qmd` does not start |
| `--no` | Installs and writes nothing, and says the search of the Harness goes through grep |

Exit 0 is done or the answer no, 1 a step failed, 2 a wrong option. A qmd of another version that is already there gets a
warning, not a reinstall. With no Profile named, the script prints the `qmd-collections` command that adds a Project's
collections later. An agent asks the user and passes the user's answer, never its own (the skill `worfy:qmd`).
```

- Что делает: три ответа — те ключи, которые печатает сам вопрос `harness/bin/qmd-install`; версия — из
  `harness/lib/qmd-common.cjs`.
- Почему здесь: п. 1 Ticket-а называет «qmd по согласию»; spec, «Решения по реализации», — без согласия Harness работает
  на grep.
- Без него: человек без приложения не знал бы, что qmd необязателен и как его поставить без First run.
- Требование: [Что строить, п. 1](../issues/09-раздел-harness-без-приложения.md#что-строить)
- Риски и пробелы test-ов: версия `2.8.3` записана на странице числом; когда её поднимут в `qmd-common.cjs`, страница
  отстанет, и test-а на это нет.

## 5. Обновление и удаление

Code: `docs/features/harness.md:398-421` · key lines: 401, 402, 405, 406, 413, 414

````markdown
**Update.** Auto-update is off by default for a marketplace that is not Anthropic's, so the update is two commands:

```
claude plugin marketplace update worfy-harness
claude plugin update worfy@worfy-harness --scope user
```

Every commit of the main branch is a new version; there are no releases. Auto-update is turned on by the switch in
`/plugin` → **Marketplaces**, or by `"autoUpdate": true` on the entry `worfy-harness` of `extraKnownMarketplaces` in
`~/.claude/settings.json`. `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` turn
it off altogether unless `FORCE_AUTOUPDATE_PLUGINS=1` is set.

**Remove.**

```
claude plugin uninstall worfy@worfy-harness --scope user
claude plugin marketplace remove worfy-harness
```

After them `settings.json`, `plugins/known_marketplaces.json` and `plugins/installed_plugins.json` of the Claude Code
folder no longer name `worfy-harness`. Outside the settings stay the copy in `plugins/cache/`, which Claude Code removes
itself after 14 days while at least one plugin is installed, and `"declinedPlugins": ["worfy@worfy-harness"]` in `.claude.json`, which does not stop a new
install. The Harness home, with the Profiles and the Gate registry, stays as it is: the commands of Claude Code do not
touch it.
````

- Что делает: команды обновления и удаления — как в ADR-0122, п. 3 и 4, и в test-е Ticket-а 01; список следов после
  удаления — тот, что держит этот test.
- Почему здесь: spec, «Решения по реализации», «Обновление руками»: инструкция даёт команду обновления и говорит, как
  включить auto-update.
- Без него: пользователь канала GitHub сидел бы на одной копии, не зная, что auto-update для этого marketplace выключен.
- Требование: [Что строить, п. 1](../issues/09-раздел-harness-без-приложения.md#что-строить)
- Риски и пробелы test-ов: включение auto-update — поведение Claude Code по его документации (ADR-0122); в коде worfy
  его нет, и test его не проверяет.

## 6. Русская страница догнана до английской

Code: `docs/features/ru/harness.md:3-3` · key lines: 3

```markdown
> Перевод [английской версии](../harness.md), commit `same-pr`.
```

- Что делает: строка осталась `same-pr`, но теперь это правда: кроме нового раздела, переведены три правки английской
  страницы, которых в русской не было, — «A Harness installed by hand» (Ticket 06), «A wait does not hold the turn»
  (`worfy-polish` 204) и строка `qmd-install` (Ticket 08).
- Почему здесь: `docs/features/README.md`, «Translation»: `same-pr` значит, что перевод совпадает с английской версией
  на commit-е, который последним менял русский файл; Ticket называет `docs/features/ru/harness.md` в «Где в коде».
- Без него: после merge `same-pr` сдвинул бы точку отсчёта на этот commit, и отставание русской страницы скрылось бы от
  `feature-docs-lag`.
- Требование: [Что строить, п. 1](../issues/09-раздел-harness-без-приложения.md#что-строить)
- Риски и пробелы test-ов: полноту перевода ни один скрипт не проверяет; `feature-docs-lag` считает только commit-ы.

## 7. Что сознательно не меняли

`README.md` — строка, которая зовёт незнакомых людей ставить Harness, ждёт решения владельца по лицензии (решение Q10
spec-а). Страница длиннее 400 строк и до Ticket-а; деление на две — правка вне «Где в коде». Код Harness не менялся:
команд, которые в коде неверны, не нашлось.

## 8. Как проверено

`node scripts/check-feature-docs.mjs` — exit 0; `node scripts/feature-docs-lag.mjs` — exit 0, `harness.md` не в списке;
четыре test-а страниц (`test/unit/check-feature-docs.test.ts`, `test/unit/feature-docs-lag.test.ts`,
`test/unit/feature-pages-line-ends.test.ts`, `test/contract/feature-pages-in-build.test.ts`) — exit 0; `pnpm typecheck`
и `pnpm lint` — exit 0. Каждая команда раздела сверена с файлом и строкой кода — список в «Итог» Ticket-а.

## Проверить себя

### 1. Почему без приложения `machine-check` запускают через путь к копии, а не по имени?

Ответ: plugin из marketplace GitHub лежит в кеше Claude Code, и его `bin/` не в PATH; папку копии называет `installPath`
в `plugins/installed_plugins.json`.

Строки: `docs/features/harness.md:354-357`

### 2. Почему auto-update нужно включать самому, и что его выключит, даже если включить?

Ответ: для marketplace не от Anthropic он выключен по умолчанию; `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` или
`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` выключают его целиком, если нет `FORCE_AUTOUPDATE_PLUGINS=1`.

Строки: `docs/features/harness.md:398-408`

### 3. Что сломалось бы, оставь PR русскую страницу без трёх недостающих правок, но с `same-pr`?

Ответ: после merge точка отсчёта отставания сдвинулась бы на этот commit, и `feature-docs-lag` больше не показал бы, что
в переводе нет разделов Ticket-ов 06, 08 и `worfy-polish` 204.

Строки: `docs/features/ru/harness.md:3-3`

## 9. Что нашёл review и что осталось

> VERIFIED
>
> worfy-harness-standalone/09 — section «Harness without the app» in docs/features/harness.md and docs/features/ru/harness.md. Reviewed head 55a9199f7 (one reviewer, lens documentation accuracy and en/ru parity); final head 334544f62 adds the two low fixes below (75ec80e28) and the Code story fragments moved with them (story-check exit 0), written and checked by the orchestrator.
>
> - Every command of the section matches the code: install, update and uninstall via .claude-plugin/marketplace.json and ADR-0122 (contract test harness-github-marketplace.test.ts:161,168,212); Claude Code 2.1.332 (machine-check:31); machine-check rows, format, exit codes 0/1/2, Git Bash lookup; qmd-install keys --yes, --no-models, --no, exit 3 without a key, @tobilu/qmd@2.8.3; connect-project --facts; the «Next wave:» line of wave-brief; the CI job order (ci.yml harness-standalone job).
> - README.md unchanged. en/ru headings identical; three earlier untranslated English changes are now in ru, so `same-pr` holds and feature-docs-lag does not list harness.md.
> - Lows fixed in 75ec80e28, story fragments in 334544f62 (en and ru): machine-check prints `run: <command>` only when there is one (machine-check:122, :262, :313-314); Claude Code removes the plugins/cache copy after 14 days only while at least one plugin is installed (ADR-0122).
> - check-feature-docs exit 0; feature-docs-lag exit 0; 65 feature-docs/marketplace tests exit 0; pnpm lint exit 0 on the final head. The merge waits for ci-ok on the final head.
>
> Not verified: auto-update settings and the 14-day cache removal are Claude Code's own behaviour (the page follows ADR-0122); the network install from GitHub — the owner's acceptance (ticket 10).
>
> Review depth: medium — ticket 09 header
> Review tokens: 101330
