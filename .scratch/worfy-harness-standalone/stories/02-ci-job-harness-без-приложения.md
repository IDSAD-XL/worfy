# Code story — worfy-harness-standalone 02: CI job «Harness без приложения», первая версия: Linux, macOS, Windows на сегодняшнем Harness

Kind: pr · Epic: worfy-harness-standalone · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

Ни один job `.github/workflows/ci.yml` не ставил plugin через `claude plugin` и не задавал `CLAUDE_CONFIG_DIR`: путь
«Harness без приложения» не проверялся нигде, ни на одной ОС. Открытым оставался и риск spec-а: нужны ли командам
`claude plugin` вход и сеть на runner-е.

- Требование: [Что происходит](../issues/02-ci-job-harness-без-приложения.md#что-происходит)

## 2. Job на трёх ОС, в Git Bash

Code: `.github/workflows/ci.yml:671-685` · key lines: 673, 679, 680, 681, 682, 685

```yaml
  harness-standalone:
    needs: changes
    if: fromJSON(needs.changes.outputs.expect)['linux-tests']
    runs-on: ${{ matrix.os }}
    timeout-minutes: 15
    strategy:
      fail-fast: false
      matrix:
        os:
          - ubuntu-26.04
          - macos-latest
          - windows-latest
    defaults:
      run:
        shell: bash
```

- Что делает: один job, по части на Linux, macOS и Windows; каждая доходит до конца сама (`fail-fast: false`). Все
  шаги — в bash, на Windows это Git Bash. Job идёт тогда же, когда `linux-tests`: при любой правке кода и на каждом
  push в main.
- Почему здесь: Ticket называет `ci.yml` и три ОС; Git Bash на Windows — риск spec-а «Windows без Git Bash».
  Условие `linux-tests` — временное: `scripts/ci-scope.mjs` не знает этого job-а, а его правка вне trail-а.
- Без него: путь без приложения ломается молча — например, на Windows, где приложения нет.
- Требование: [Что строить](../issues/02-ci-job-harness-без-приложения.md#что-строить)
- Риски и пробелы test-ов: job не входит в `ci-ok` (п. 4 не сделан, см. «Итог» Ticket-а): красный job не мешает
  merge, пока `scripts/ci-scope.mjs` его не назовёт. Его macOS-часть занимает ещё один из 5 macOS runner-ов.

## 3. Claude Code той версии, что несёт Agent SDK приложения

Code: `.github/workflows/ci.yml:698-711` · key lines: 703, 704, 705, 709, 711

```yaml
      - name: Install the Claude Code of that Agent SDK
        env:
          SDK: ${{ steps.sdk.outputs.version }}
          PREFIX: ${{ runner.temp }}/claude-code
        run: |
          version="$(npm view "@anthropic-ai/claude-agent-sdk@$SDK" claudeCodeVersion)"
          [ -n "$version" ] || { echo "the Agent SDK $SDK names no claudeCodeVersion"; exit 1; }
          npm install --prefix "$PREFIX" --no-audit --no-fund "@anthropic-ai/claude-code@$version"
          "$PREFIX/node_modules/.bin/claude" --version
      - name: Install the plugin, connect the practice project, run gate fast and epic-status
        env:
          CLAUDE: ${{ runner.temp }}/claude-code/node_modules/.bin/claude
          WORK: ${{ runner.temp }}/harness-standalone
        run: bash harness/bin/tests/fixtures/standalone-project/check.sh harness "$WORK"
```

- Что делает: берёт версию Agent SDK из `package.json` (шаг выше), спрашивает у npm его `claudeCodeVersion` и ставит
  ровно этот Claude Code в `runner.temp`. Пустой ответ npm останавливает шаг. Затем запускает `check.sh` с этим
  `claude`.
- Почему здесь: выбор этого PR, Ticket о версии молчит (записан в «Итог»): job ставит plugin тем Claude Code, с
  которым работает приложение, и обновление SDK не требует правки пути проверок.
- Без него: job взял бы последний Claude Code из npm, и его красный мог бы прийти от чужой версии.
- Требование: [Что строить](../issues/02-ci-job-harness-без-приложения.md#что-строить)
- Риски и пробелы test-ов: `test/contract/ci-workflow.test.ts` проверяет текст шагов, не их запуск. Что путь с
  `\` из `runner.temp` работает в Git Bash на Windows, покажет только сам job.

## 4. Установка plugin-а в свежую папку Claude Code

Code: `harness/bin/tests/fixtures/standalone-project/check.sh:47-67` · key lines: 48, 49, 57, 58, 63, 66

```bash
step "install the plugin from $SOURCE into $CLAUDE_CONFIG_DIR"
"$CLAUDE" plugin marketplace add "$SOURCE" || fail "claude plugin marketplace add failed"
"$CLAUDE" plugin install worfy@worfy-harness || fail "claude plugin install worfy@worfy-harness failed"
# The installed copy must lie inside the fresh Claude Code folder: an entry pointing back at the
# checkout would check the scripts of the repository, not what the install gave (exit 2).
PLUGIN="$(node -e '
const fs = require("node:fs"), path = require("node:path")
const dir = process.env.CLAUDE_CONFIG_DIR
const entry = JSON.parse(fs.readFileSync(path.join(dir, "plugins", "installed_plugins.json"), "utf8")).plugins?.["worfy@worfy-harness"]?.[0]
if (!entry?.installPath) process.exit(1)
const inside = path.relative(fs.realpathSync.native(dir), fs.realpathSync.native(entry.installPath))
if (inside === "" || inside.startsWith("..") || path.isAbsolute(inside)) { process.stdout.write(entry.installPath); process.exit(2) }
process.stdout.write(entry.installPath)
')"
case $? in
    0) ;;
    2) fail "the installed copy $PLUGIN is not inside the Claude Code folder $CLAUDE_CONFIG_DIR" ;;
    *) fail "worfy@worfy-harness is not in $CLAUDE_CONFIG_DIR/plugins/installed_plugins.json" ;;
esac
[ -f "$PLUGIN/hooks/gate.mjs" ] || fail "the installed copy $PLUGIN has no hooks/gate.mjs"
echo "installed: $PLUGIN"
```

- Что делает: добавляет `harness/` как marketplace `worfy-harness` и ставит из него plugin `worfy` в папку
  `CLAUDE_CONFIG_DIR`, которую скрипт выше направил в рабочую папку (там же `HOME` и `USERPROFILE`). Дальше скрипт
  работает только с установленной копией: её путь — `installPath` из `installed_plugins.json`, и он обязан лежать
  внутри `CLAUDE_CONFIG_DIR` (сравнение по настоящим путям), иначе exit 1 с этим именем шага.
- Почему здесь: Ticket просит «свежую временную папку Claude Code, установку plugin-а из папки репозитория».
  Marketplace — `harness/.claude-plugin/marketplace.json`, тот же, что ставит приложение; manifest в корне — п. 3
  Ticket-а 01.
- Без него: job проверял бы скрипты из checkout-а, а не то, что получает человек после `claude plugin install`.
- Требование: [Что строить](../issues/02-ci-job-harness-без-приложения.md#что-строить)
- Риски и пробелы test-ов: contract test подменяет `claude`: подставной скрипт копирует папку в
  `plugins/cache/` (без tests и evals) и пишет ту же запись `installed_plugins.json`, а со `STANDIN_INSTALL=checkout`
  указывает на сам checkout — тогда скрипт красный (ревью, раунд 1). Настоящий Claude Code скрипт видит только в CI и
  при ручном запуске (на Mac — без сети, exit 0).

## 5. Gate fast и epic-status — из установленной копии

Code: `harness/bin/tests/fixtures/standalone-project/check.sh:81-93` · key lines: 82, 85, 86, 89, 92, 93

```bash
step "gate fast in the practice project"
out="$(cd "$PROJECT" && node "$PLUGIN/hooks/gate.mjs" fast </dev/null 2>&1)"
rc=$?
printf '%s\n' "$out"
[ "$rc" -eq 0 ] || fail "gate fast: exit $rc"
[[ "$out" == *"[gate] green ("* ]] || fail "gate fast: exit 0 without the line [gate] green (…)"

step "epic-status of the practice epic"
out="$(cd "$PROJECT" && node "$PLUGIN/bin/epic-status" demo 2>&1)"
rc=$?
printf '%s\n' "$out"
[ "$rc" -eq 0 ] || fail "epic-status demo: exit $rc"
[[ "$out" == *"demo 0/1"* ]] || fail "epic-status demo: no line of the practice epic (demo 0/1)"
```

- Что делает: в учебном Project-е (подключён выше через `project-connect --no-qmd` и `draft.json`) запускает gate fast
  и требует exit 0 вместе со строкой `[gate] green (` — exit 0 бывает и у «nothing ran». Потом `epic-status demo`
  должен дать exit 0 и строку `demo 0/1`. Любой провал — exit 1 и имя шага в stderr, значит и красный job.
- Почему здесь: Ticket: «`gate fast` зелёный, `epic-status` видит учебный Epic», и job красный, когда любой из них
  падает.
- Без него: job был бы зелёным при «nothing ran» или при пустом ответе `epic-status`.
- Требование: [Готово, когда](../issues/02-ci-job-harness-без-приложения.md#готово-когда)
- Риски и пробелы test-ов: красные случаи проверены на копии fixture, а не временной поломкой в PR, как просит п. 2:
  сломанный `sum.mjs` (gate red), пустой `root.fast` в `draft.json` (gate exit 0 без зелёной строки), переименованный
  Epic (`epic-status` exit 1), второй Ticket (`epic-status` exit 0 со строкой `demo 0/2`).

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/ci-workflow.test.ts` — exit 1 до правки `ci.yml` (3 красных), exit 0
  после; `test/contract/harness-standalone.test.ts` — exit 0 (7 test-ов; раунд 1 ревью добавил три: checkout вместо
  копии, gate без зелёной строки, `demo 0/2`).
- Раунд 1 ревью: mutant `true` вместо проверки строки `[gate] green (` и `true` вместо проверки `demo 0/1` — красные в
  новых test-ах; mutant без отказа по `installPath` вне `CLAUDE_CONFIG_DIR` — красный.
- `check.sh` с настоящим Claude Code 2.1.332 в `sandbox-exec` без сети — exit 0: `[gate] green (fast)`, строка
  `demo 0/1`.
- Mutant-ы красные: без проверки exit code gate, без проверок `epic-status`, `match` черновика не на Project, без
  проверки установки, без Windows в matrix, Claude Code без версии.
- `pnpm lint`, `pnpm typecheck` — exit 0; `test/contract/harness-scripts-1…4.test.ts` — exit 0;
  `bash harness/bin/tests/plugin-neutral.test.sh` — exit 0.

## Проверить себя

### 1. Почему скрипт не верит одному exit 0 у gate fast?

Ответ: gate отвечает exit 0 и когда ничего не запустил («nothing ran») или не смог проверить; зелёный — только со
строкой `[gate] green (`.

Строки: `harness/bin/tests/fixtures/standalone-project/check.sh:85-86`

### 2. Почему job не ставит последний Claude Code из npm?

Ответ: он берёт `claudeCodeVersion` того Agent SDK, что закреплён в `package.json`, — версию, с которой работает
приложение; пустой ответ npm останавливает шаг, а не ставит что попало.

Строки: `.github/workflows/ci.yml:703-705`
