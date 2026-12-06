# Code story — worfy-harness-standalone 01: ADR о канале GitHub; manifest marketplace в корне репозитория, без версии в источнике

Kind: pr · Epic: worfy-harness-standalone · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Harness ставило только приложение: из своего локального marketplace `harness/.claude-plugin/marketplace.json`
(ADR-0040). В корне репозитория manifest-а marketplace не было, и человек без приложения не мог поставить Harness
одной командой Claude Code. ADR-0040 отклонял marketplace на GitHub доводом «нужны сеть и доступ к
private-репозиторию», а репозиторий публичный с 2026-10-28.

- Требование: [Что происходит](../issues/01-adr-канала-github-и-manifest-в-корне.md#что-происходит)

## 2. Manifest marketplace в корне

Code: `.claude-plugin/marketplace.json:1-14` · key lines: 2, 9, 10

```json
{
  "name": "worfy-harness",
  "owner": { "name": "worfy" },
  "metadata": {
    "description": "The GitHub marketplace of the worfy Harness: the plugin is the folder harness/ of this repository, and its version is the commit SHA (ADR-0122). worfy itself installs from its own local marketplace, harness/.claude-plugin/marketplace.json (ADR-0040)."
  },
  "plugins": [
    {
      "name": "worfy",
      "source": "./harness",
      "description": "The worfy Harness: rules, agents, skills, scripts and hooks of the epic → ticket → wave workflow"
    }
  ]
}
```

- Что делает: делает корень репозитория marketplace-ом `worfy-harness` с одним plugin-ом `worfy` из подпапки
  `harness/`. Поля `version` нет ни здесь, ни в `harness/.claude-plugin/plugin.json`: Claude Code берёт версией SHA
  commit-а (12 знаков). Установка — `claude plugin marketplace add IDSAD-XL/worfy` и
  `claude plugin install worfy@worfy-harness --scope user`.
- Почему здесь: Ticket называет `.claude-plugin/marketplace.json` в «Где в коде»; имя `worfy-harness` — то же, что у
  локального marketplace приложения (ADR-0122, пункт 1: один marketplace с этим именем у пользователя); версии нет
  по возражению 1 критика, принятому владельцем.
- Без него: `claude plugin marketplace add` на репозиторий отвечает ошибкой, и без приложения Harness не поставить.
- Требование: [Что строить](../issues/01-adr-канала-github-и-manifest-в-корне.md#что-строить)
- Риски и пробелы test-ов: установка с GitHub по сети (`IDSAD-XL/worfy`) не проверена — test-ы сеть не трогают; её
  проверяет приёмка владельца, Ticket 10. Описание в `metadata` test не читает.

## 3. Удаление без записей в настройках

Code: `test/contract/harness-github-marketplace.test.ts:168-181` · key lines: 171, 173, 178, 180

```ts
    claudeOk('plugin', 'uninstall', PLUGIN_ID, '--scope', 'user')
    claudeOk('plugin', 'marketplace', 'remove', MARKETPLACE)
    // The settings of Claude Code and its records of marketplaces and installed plugins name it no more.
    for (const file of SETTINGS_FILES) {
      const path = join(claudeHome, file)
      if (existsSync(path)) expect({ file, text: readFileSync(path, 'utf8') }).not.toMatchObject({ text: expect.stringContaining(MARKETPLACE) as unknown })
    }
    // What does name it: the plugin cache, which Claude Code clears itself; failed telemetry (no
    // network here); and the global state file, whose one mention is `declinedPlugins`, the record
    // that the user turned the plugin down, so that no project recommends it again.
    expect(filesMentioning(MARKETPLACE).filter((file) => !/^(plugins[/\\]cache|telemetry)[/\\]/.test(file))).toEqual(['.claude.json'])
    const state = readJson(join(claudeHome, '.claude.json'))
    expect(state.declinedPlugins).toEqual([PLUGIN_ID])
    expect(JSON.stringify({ ...state, declinedPlugins: [] })).not.toContain(MARKETPLACE)
```

- Что делает: после установки из этого checkout-а бинарем Claude Code из пакета SDK (песочница: `HOME` и
  `CLAUDE_CONFIG_DIR` во временной папке, сеть закрыта) удаляет plugin и marketplace и проверяет, что `settings.json`,
  `plugins/known_marketplaces.json` и `plugins/installed_plugins.json` не называют `worfy-harness`. Остальные следы
  перечислены явно: кеш, telemetry и `declinedPlugins` в `.claude.json`; новый след сделает test красным.
- Почему здесь: пункт 1 «Готово, когда» требует проверки на чистой папке Claude Code; приём песочницы и бинаря SDK
  взят из `test/contract/harness-install.test.ts`. Что считать «настройками», Ticket не говорит — выбор записан в
  «Итог».
- Без него: след в настройках после удаления (например, оставшийся `extraKnownMarketplaces`) прошёл бы незамеченным.
- Требование: [Готово, когда](../issues/01-adr-канала-github-и-manifest-в-корне.md#готово-когда)
- Риски и пробелы test-ов: проверено на бинаре SDK 0.3.332; другая версия Claude Code может оставлять другие следы —
  тогда test покраснеет при обновлении SDK. На Linux и Windows test впервые пойдёт в CI этого PR.

## 4. Обновление на следующий commit

Code: `test/contract/harness-github-marketplace.test.ts:208-215` · key lines: 211, 212, 214

```ts
    writeFileSync(join(repo, 'harness', 'README.md'), 'second\n')
    git(repo, 'commit', '--quiet', '-am', 'second')
    const second = git(repo, 'rev-parse', 'HEAD')
    claudeOk('plugin', 'marketplace', 'update', MARKETPLACE)
    claudeOk('plugin', 'update', PLUGIN_ID, '--scope', 'user')
    const after = listedPlugin()
    expect({ version: after?.version, isCommit: isCommit(after?.version, second) }).toMatchObject({ isCommit: true })
    expect(after).toMatchObject({ enabled: true })
```

- Что делает: в маленьком git-репозитории с тем же manifest-ом (байт в байт) и тем же `plugin.json` делает второй
  commit и проверяет, что `marketplace update` и `plugin update` переводят plugin на SHA этого commit-а.
- Почему здесь: пункт 1 «Готово, когда» — «обновляется командами `claude plugin`»; на этом checkout-е нового commit-а
  в test-е не сделать, поэтому репозиторий маленький.
- Без него: поле `version` в manifest-е или в `plugin.json` держало бы всех на одной копии, а test установки этого бы
  не показал (mutant с `"version"` красный и здесь).
- Требование: [Что строить](../issues/01-adr-канала-github-и-manifest-в-корне.md#что-строить)
- Риски и пробелы test-ов: обновление идёт из папки, а не с GitHub; путь `git-subdir` и клон по сети не проверены.

## 5. ADR-0040 ссылается на новый ADR

Code: `docs/adr/0040-harness-delivery-local-marketplace.md:149-153` · key lines: 149, 152

```md
- 2026-12-05 — довод против marketplace на GitHub в «Considered Options» («нужны сеть и доступ к private-репозиторию»)
  снят: репозиторий публичный с 2026-10-28. Для людей без приложения Harness ставится с GitHub, из manifest-а
  `.claude-plugin/marketplace.json` в корне репозитория, версия — SHA commit-а
  ([ADR-0122](0122-harness-github-marketplace-channel.md), `worfy-harness-standalone` Ticket 01). Доставка Harness
  приложением по этому ADR не меняется.
```

- Что делает: датированная поправка снимает довод ADR-0040 и ведёт на ADR-0122, где записаны канал, версия по SHA,
  команды обновления, auto-update и удаления, установка из клона.
- Почему здесь: правило ADR Project-а — текст принятого ADR не переписывается, изменение дописывается в
  `## Amendments`; Ticket называет ADR-0040 в «Где в коде».
- Без него: ADR-0040 по-прежнему отклонял бы канал, который теперь есть.
- Требование: [Готово, когда](../issues/01-adr-канала-github-и-manifest-в-корне.md#готово-когда)
- Риски и пробелы test-ов: форму ссылок и порядок ADR проверяют unit test-ы `docs-remote-links` и `docs-adr-order`; смысл
  — только ревью.

## 6. Скрипт job-а принимает папку marketplace, корень репозитория тоже

Code: `harness/bin/tests/fixtures/standalone-project/check.sh:29-32` · key lines: 31, 32

```bash
[ "$#" -eq 2 ] || fail "usage: bash check.sh <marketplace folder> <work folder>"
HERE="$(node_dir "$(dirname "$0")")" || fail "cannot read the folder of check.sh"
SOURCE="$(node_dir "$1")" || fail "no marketplace folder $1"
[ -f "$SOURCE/.claude-plugin/marketplace.json" ] || fail "$1 holds no .claude-plugin/marketplace.json: not a marketplace folder"
```

- Что делает: первый аргумент — папка marketplace: корень репозитория (manifest ведёт plugin `worfy` в `harness/`)
  или сам `harness/`. Папку без `.claude-plugin/marketplace.json` скрипт отвергает до установки, с понятной строкой.
  Остальной скрипт работает только с установленной копией, поэтому другой правки ему не нужно.
- Почему здесь: второй PR Ticket-а 01 — пункт 3 «Готово, когда»: job ставит plugin через manifest в корне; этот
  скрипт и есть шаг job-а (Ticket 02). Выбор «аргумент, а не второй шаг» записан в «Итог».
- Без него: корень с ошибкой в пути дал бы невнятный отказ `marketplace add`; описание скрипта звало бы аргумент
  «папкой harness».
- Требование: [Готово, когда](../issues/01-adr-канала-github-и-manifest-в-корне.md#готово-когда)
- Риски и пробелы test-ов: сама строка job-а в `.github/workflows/ci.yml` в этом PR не изменена — guard hook не дал
  (ветка не по шаблону `<epic>/<NN>`), job по-прежнему передаёт `harness`.

## 7. Stand-in `claude` идёт по `source` manifest-а

Code: `test/contract/harness-standalone.test.ts:42-48` · key lines: 45, 47

```ts
if (args.startsWith("plugin marketplace add ")) {
  const folder = process.argv[5]
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, ".claude-plugin", "marketplace.json"), "utf8"))
  const entry = (manifest.plugins || []).find((plugin) => plugin.name === "worfy")
  if (manifest.name !== "worfy-harness" || typeof entry?.source !== "string") process.exit(1)
  fs.writeFileSync(kept, path.resolve(folder, entry.source))
} else if (args === "plugin install worfy@worfy-harness" && process.env.STANDIN_FAIL !== "install") {
```

- Что делает: stand-in запоминает не саму папку marketplace, а папку, куда указывает `source` записи `worfy`;
  `install` копирует её. Для корня это `harness/`, для `harness/` — она сама.
- Почему здесь: прежний stand-in копировал папку целиком; с корнем он поставил бы весь репозиторий, и test не
  отличил бы верный `source` от неверного.
- Без него: красный случай с `"source": "./"` (установленная копия без `hooks/gate.mjs` наверху) не мог бы
  покраснеть.
- Требование: [Готово, когда](../issues/01-adr-канала-github-и-manifest-в-корне.md#готово-когда)
- Риски и пробелы test-ов: stand-in понимает только строковый `source` в папке; `github`, `git-subdir` и `url` он
  не знает — для этого случай с бинарём (шаг 8).

## 8. Тот же скрипт с настоящим Claude Code, через корень

Code: `test/contract/harness-standalone.test.ts:207-224` · key lines: 207, 217, 221, 222

```ts
    const result = check(FIXTURE, env, REPO, sdkClaude())
    expect(result.stderr).not.toContain('harness-standalone:')
    expect(result.status, result.stdout + result.stderr).toBe(0)
    expect(result.stdout).toContain('[gate] green (fast)')
    expect(result.stdout).toMatch(/ · demo 0\/1 · main · ticket 01 — A sum function/)

    // The marketplace Claude Code knows is the repository root, and the copy it installed is harness/
    // (the plugin worfy at its top), not the whole repository.
    const claudeHome = join(result.work, 'home', '.claude')
    const known = JSON.parse(readFileSync(join(claudeHome, 'plugins', 'known_marketplaces.json'), 'utf8')) as Record<string, { source?: { path?: string } }>
    expect(realpathSync.native(known['worfy-harness']?.source?.path ?? '')).toBe(realpathSync.native(REPO))
    const installed = JSON.parse(readFileSync(join(claudeHome, 'plugins', 'installed_plugins.json'), 'utf8')) as { plugins: Record<string, Array<{ installPath: string }>> }
    const copy = installed.plugins['worfy@worfy-harness']?.[0]?.installPath ?? ''
    expect(JSON.parse(readFileSync(join(copy, '.claude-plugin', 'plugin.json'), 'utf8'))).toMatchObject({ name: 'worfy' })
    expect(existsSync(join(copy, 'hooks', 'gate.mjs'))).toBe(true)
    expect(existsSync(join(copy, 'harness'))).toBe(false)
    expect(existsSync(join(copy, 'src'))).toBe(false)
  }, ms(180_000))
```

- Что делает: запускает `check.sh` с корнем репозитория и бинарём Claude Code из пакета SDK, без сети (proxy на
  закрытый порт; на Windows `APPDATA`, `LOCALAPPDATA`, `TEMP` — в папке test-а). Ждёт то же, что job: exit 0,
  зелёный gate fast, строку `demo 0/1`. Потом проверяет, что Claude Code знает marketplace по пути корня, а
  установленная копия — `harness/`, а не весь репозиторий.
- Почему здесь: бриф раунда — проверка `check.sh` с корнем теми же командами `claude plugin`, что гоняет job, без
  сети и входа; бинарь SDK уже гоняют локально `test/contract/harness-github-marketplace.test.ts` и
  `test/contract/harness-install.test.ts`.
- Без него: зелёный stand-in не доказывал бы, что настоящий Claude Code ставит из корня то, с чем работает скрипт.
- Требование: [Готово, когда](../issues/01-adr-канала-github-и-manifest-в-корне.md#готово-когда)
- Риски и пробелы test-ов: бинарь SDK, а не Claude Code из npm той же версии, что ставит job; на Linux и Windows
  случай впервые пойдёт в CI этого PR. Предел 180 с — как у случаев с бинарём в соседнем test-е.

## 9. Что сознательно не меняли

- `harness/.claude-plugin/marketplace.json` и `harness/.claude-plugin/plugin.json` — как были; test держит их форму: имя, источник и отсутствие `version` в обоих manifest-ах.
- `.github/workflows/ci.yml`: в первом PR job-а ещё не было. Во втором PR строку шага (`check.sh harness "$WORK"` →
  `check.sh . "$WORK"`) и её ожидание в `test/contract/ci-workflow.test.ts` не изменили: guard hook отказал ветке
  `worfy-harness-standalone/01-ci-root` — она не по шаблону `<epic>/<NN>`. Правку делает Orchestrator.

## 10. Как проверено

- `node scripts/vitest-electron.mjs test/contract/harness-github-marketplace.test.ts` — exit 1 без `.claude-plugin/`
  (3 из 5 красные), exit 0 с manifest-ом (5 из 5).
- Mutant-ы, все exit 1: `source "./"`; `"version": "1.0.0"` в записи plugin-а; имя `worfy-gh`; `"version"` в
  `harness/.claude-plugin/plugin.json`.
- `node scripts/vitest-electron.mjs test/unit/docs-adr-order.test.ts test/unit/docs-remote-links.test.ts test/contract/harness-github-marketplace.test.ts test/contract/harness-install.test.ts`
  — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0.
- Второй PR: `node scripts/vitest-electron.mjs test/contract/harness-standalone.test.ts test/contract/harness-github-marketplace.test.ts test/contract/ci-workflow.test.ts`
  — exit 0; `bash harness/bin/tests/plugin-neutral.test.sh` — exit 0; gate fast — exit 0, `[gate] green (fast)`.
  Mutant-ы, оба exit 1: проверка manifest-а в `check.sh` снята; `marketplace add "$SOURCE/harness"` вместо корня.

## Проверить себя

### 1. Почему в manifest-е нет поля `version`, хотя у приложения версия `<semver>+<SHA>`?

Ответ: без `version` Claude Code берёт версией SHA commit-а, и каждый commit доходит до пользователей канала;
строку `<semver>+<SHA>` пишет только сборка приложения в свою копию.

Строки: `test/contract/harness-github-marketplace.test.ts:208-215`

### 2. Что после удаления остаётся в папке Claude Code и почему test всё же зелёный?

Ответ: кеш plugin-а, telemetry и `declinedPlugins` в `.claude.json`; это не настройки, test перечисляет их явно и
требует, чтобы `settings.json` и записи marketplace-ов и plugin-ов `worfy-harness` не называли.

Строки: `test/contract/harness-github-marketplace.test.ts:171-181`

### 3. Почему stand-in пришлось научить читать `source`, если `check.sh` его не читает?

Ответ: `check.sh` только передаёт папку; что ставить, решает Claude Code по `source`. Stand-in, копирующий папку
целиком, поставил бы с корня весь репозиторий и не отличил бы `"./harness"` от `"./"`.

Строки: `test/contract/harness-standalone.test.ts:45-47`

## 11. Что нашёл review и что осталось

> VERIFIED
>
> Round 2 of PR #2671 (worfy-harness-standalone 01: the GitHub channel of the Harness), head 87cf3b235, narrow: the adr lens on the delta b7ceedbc2..87cf3b235 (the correctness lens was VERIFIED in round 1).
> - The med of round 1 is closed: a `"version"` in the plugin entry of harness/.claude-plugin/marketplace.json now turns test/contract/harness-github-marketplace.test.ts:52-59 red (exit 1), so ADR-0122's «no version in both» holds.
> - The lows are fixed: «3 из 5» in the ticket (:82) and the Code story (:134); `PR: #2671`; ADR-0122 :95-98 names the version difference with ADR-0019 (no Amendment, as the brief says). The silent re-pointing of the app's `worfy-harness` entry by `marketplace add <repo root>` is backed by the message string in the Claude Code 0.3.332 binary and by the round-1 correctness run.
> - Low, not blocking: ADR-0122 :63 quotes the path as `dir:…/harness`; for an app user the local marketplace lives under the Harness home's `plugin/` folder (ADR-0122 :12), so the message ends in `/plugin`.
> - Item 3 (a step in the «Harness без приложения» job) stays open until ticket 02 creates that job.
> - Ran: the mutant exit 1; harness-github-marketplace, docs-adr-order, docs-remote-links exit 0; story-check on 87cf3b235 exit 0; the evidence SHA d6277210c is on the branch.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 189574

Code: `test/contract/harness-github-marketplace.test.ts:52-59` · key lines: 52

```ts
  it("keeps the app's local marketplace as it was: the same name, the plugin worfy at its own folder, no version", () => {
    const local = readJson(join(REPO, 'harness', '.claude-plugin', 'marketplace.json'))
    expect(local.name).toBe(MARKETPLACE)
    expect(local).not.toHaveProperty('version')
    const plugins = local.plugins as MarketplaceEntry[]
    expect(plugins.map(({ name, source }) => ({ name, source }))).toEqual([{ name: 'worfy', source: './' }])
    expect(plugins[0]).not.toHaveProperty('version')
  })
```
