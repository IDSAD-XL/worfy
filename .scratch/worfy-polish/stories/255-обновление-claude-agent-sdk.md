# Code story — worfy-polish 255: Обновление `@anthropic-ai/claude-agent-sdk` с 0.3.332 до текущей версии

Kind: pr · Epic: worfy-polish · Ticket: 255 · PR: - · Language: ru

## 1. Что было не так

`package.json` держал SDK на 0.3.332 (Claude Code 2.1.332). Его `supportedModels()` называет `opus` моделью Opus 5.5,
а владелец ждёт Opus 5.6 в model picker. Dependabot PR #2505 (0.3.352) и #3202 (0.3.353) были красными в одном и том
же месте: `test/contract/sdk-compat.test.ts` — manifest и снятые сообщения SDK остались от 0.3.332.

- Требование: [Что происходит](../issues/255-обновление-claude-agent-sdk.md#что-происходит)

## 2. Версия SDK

Code: `package.json:33-33` · key lines: 33

```json
    "@anthropic-ai/claude-agent-sdk": "0.3.354",
```

- Что делает: ставит SDK 0.3.354 с Claude Code 2.1.354; платформенные пакеты идут за ним в `pnpm-lock.yaml`. Тот же
  `supportedModels()` под stand-in Messages API называет `opus` уже «Opus 5.6», `sonnet` — «Sonnet 5.6».
- Почему здесь: Ticket называет `package.json` и `pnpm-lock.yaml` в «Где в коде».
- Без него: picker остаётся на моделях 2.1.332.
- Требование: [Что делаем](../issues/255-обновление-claude-agent-sdk.md#что-делаем)
- Риски и пробелы test-ов: строки picker-а приходят из SDK во время работы; test-а, который видит Opus 5.6 в
  настоящем picker-е, нет (вход по подписке может дать другой список, чем stand-in с ключом).

## 3. Свежий релиз и `minimumReleaseAge` pnpm

Code: `pnpm-workspace.yaml:19-23` · key lines: 22

```yaml
# pnpm 11 installs no version younger than a day (minimumReleaseAge). The Agent SDK 0.3.354 was a few hours old when
# worfy-polish 255 raised it (Opus 5.6 in the model picker), so `pnpm install` listed these exact versions here itself.
# Once they are a day old the entries do nothing and may go.
minimumReleaseAgeExclude:
  - '@anthropic-ai/claude-agent-sdk-darwin-arm64@0.3.354'
```

- Что делает: исключение из суточной задержки pnpm только для девяти точных версий пакетов SDK; эти строки
  записал сам `pnpm install`, комментарий объясняет их.
- Почему здесь: файла нет в «Где в коде»; его изменил `pnpm install`, без него установка 0.3.354 сегодня не идёт.
- Без него: `pnpm install` отказывается ставить версию моложе суток.
- Требование: [Что делаем](../issues/255-обновление-claude-agent-sdk.md#что-делаем)
- Риски и пробелы test-ов: исключение по точной версии, другие пакеты по-прежнему ждут сутки.

## 4. Правила Claude memory проверены поведением

Code: `src/main/claude-home/memory.ts:6-12` · key lines: 8, 9, 11

```ts
// The rules mirror Claude Code 2.1.332, the native binary of @anthropic-ai/claude-agent-sdk 0.3.332 (the runtime the
// pinned SDK ships; the method names below are the binary's own, the rest of it is minified). The binary of 2.1.354
// (SDK 0.3.354) carries no readable source of them, so worfy-polish 255 checked them by behaviour instead: the same 18
// cases (each folder rule and rejected value below, a linked worktree, an NFD folder name, both index limits at the
// limit and one past it, the stamp of a written entry) run on 2.1.332 and on 2.1.354 against the Messages API
// stand-in, and both name the same folder, cut the index at the same place and stamp the same keys as claudeMemoryDir
// and the limits here expect:
```

- Что делает: записывает, как правило папки памяти, пределы `MEMORY.md` и штамп frontmatter проверены на 2.1.354;
  `MEMORY_RULE_CLAUDE_CODE` теперь `2.1.354`.
- Почему здесь: `sdk-compat.test.ts` краснеет, пока константа отстаёт от Claude Code в manifest, и просит прочитать
  правила заново. В бинарнике 2.1.354 исходника этих правил нет, поэтому одна и та же проба шла на старом и новом
  бинарнике: 18 случаев дали одно и то же, и папку, которую назвал Claude Code, `claudeMemoryDir` называет так же.
- Без него: test «the Claude memory rules were read from the Claude Code of the manifest» красный.
- Требование: [Что делаем](../issues/255-обновление-claude-agent-sdk.md#что-делаем)
- Риски и пробелы test-ов: проба лежит вне репозитория (scratchpad), CI её не гоняет; Windows-правила (диск, UNC)
  поведением не проверены, только на macOS.

## 5. Снятия без модели и запись событий

Code: `test/unit/claude-init-plugins.test.ts:103-103` · key lines: 103

```ts
    expect(notice?.details).toContain('Claude Code: 2.1.354')
```

- Что делает: notice «Harness did not load» называет версию из нового снятия `init-plugin-errors.jsonl`.
  Заново сняты на 2.1.354 без модели и без входа: `no-login`, `init-plugin-errors`, `plugin-mcp-name-*`,
  `plugin-mcp-live-*`, `test/fixtures/mcp-live/*.json`; `test/fixtures/sdk-events/claude.json` записан заново для них.
- Почему здесь: Ticket велит менять ожидания test-ов только там, где их меняет сам SDK; версия в notice берётся из
  снятого `system/init`.
- Без него: test ждёт 2.1.332 от снятия 2.1.354.
- Требование: [Тесты](../issues/255-обновление-claude-agent-sdk.md#тесты)
- Риски и пробелы test-ов: снятия с моделью (`init`, `controls`, `stop-hook`, `permissions`, `bypass`,
  `background-tasks`, `plugin-known-*`, `plugin-workflow-hooks-*`, `plugin-env-file-sdk`, `plugin-integrations-*`)
  остались от 2.1.332, поэтому «every captured system/init comes from the Claude Code of the manifest» красный до
  платного снятия владельцем.

## 6. Как проверено

- `node scripts/vitest-electron.mjs` на 38 файлах SDK, памяти и Claude driver — exit 1: 999 passed, 1 failed
  (только проверка версии `system/init` снятий с моделью).
- `pnpm typecheck` exit 0, `pnpm lint` exit 0.

## Проверить себя

1. Почему `MEMORY_RULE_CLAUDE_CODE` поднят без чтения исходника правил?
   - Ответ: в бинарнике 2.1.354 исходника нет; правила проверены поведением — та же проба на 2.1.332 и 2.1.354 дала
     одинаковый результат, совпадающий с `claudeMemoryDir`.
   - Строки: `src/main/claude-home/memory.ts:6-12`
2. Что перестанет работать, если убрать `minimumReleaseAgeExclude` сегодня?
   - Ответ: `pnpm install` не поставит SDK 0.3.354 — ему меньше суток; через сутки строки ничего не меняют.
   - Строки: `pnpm-workspace.yaml:19-23`
