# 04 — Мост status line в Harness home

Type: task
Status: done 2026-12-05T07:05Z
PR: #2652
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 04; «Проблема» (status line ломается после удаления приложения);
«Решения по реализации» («Status line без bundle»); «Решения по test-ам» (unit test-ы на мост status line); история 17;
«Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Мост, который `statusLine` Claude Code запускает перед командой пользователя, лежит в `Resources` приложения:
  `bridgeFile(platform, resourcesPath)` в `src/main/harness/status-line.ts:10-28`, сами скрипты —
  `scripts/statusline-bridge.sh` и `scripts/statusline-bridge.mjs`. После удаления приложения путь в `statusLine` не
  существует, и status line терминала ломается.
- Ticket-ы, которые пишут в `~/.claude`, проверяются в песочнице: `HOME` и `CLAUDE_CONFIG_DIR` во временной папке.

## Что строить

1. **Мост лежит в Harness home** (`~/.claude/worfy-harness`), а не внутри приложения: installer кладёт его туда, а
   `statusLine` указывает на него.
2. **Без приложения** мост отдаёт строку предыдущей команды пользователя — той, что стояла в `statusLine` до worfy.
3. Миграция: у машины, где `statusLine` уже указывает на мост внутри приложения, путь переписывается на мост в Harness
   home.
4. Строка «Limits from terminal» First run видит новый путь.

## Где в коде

- `src/main/harness/status-line.ts` — путь моста
- `scripts/statusline-bridge.sh`, `scripts/statusline-bridge.mjs` — мост
- `src/main/harness/migrate/plan.ts`, `src/main/harness/migrate/apply.ts` — перенос пути
- `src/main/first-run/checks.ts` — строка «Limits from terminal»
- `test/contract/statusline-bridge.test.ts` — test моста

## Готово, когда

- [ ] Contract test в песочнице (`HOME` и `CLAUDE_CONFIG_DIR` во временной папке): после установки `statusLine`
      указывает на мост в Harness home; мост без папки приложения печатает строку предыдущей команды пользователя.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/statusline-bridge.test.ts test/contract/harness-migrate.test.ts` exit 0 · mac - · ce559453c099e9e21052e96c95074edf3dfe86e7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/statusline-bridge.test.ts test/contract/harness-migrate.test.ts` exit 0 · mac - · 51b6691fb5eb729e0123ba2a3b20fb8a34277283
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/statusline-bridge.test.ts test/contract/harness-migrate.test.ts test/contract/main-status-line-wiring.test.ts` exit 0 · mac - · 78f44af60fc63d044876c7f8f466bc0124f9a002
  - evidence: review pass · PR #2652 · - - · dff5c4ca0caf60b43598c14ca43b4e21c713957a
- [ ] Unit test-ы: прежний путь внутри приложения переписывается на мост в Harness home; чужая команда `statusLine`
      без моста не трогается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/statusline-harness-home.test.ts test/unit/first-run-windows.test.ts` exit 0 · mac - · ce559453c099e9e21052e96c95074edf3dfe86e7
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/statusline-harness-home.test.ts test/unit/first-run-windows.test.ts` exit 0 · mac - · 51b6691fb5eb729e0123ba2a3b20fb8a34277283
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/statusline-harness-home.test.ts test/unit/first-run-windows.test.ts` exit 0 · mac - · 78f44af60fc63d044876c7f8f466bc0124f9a002
  - evidence: review pass · PR #2652 · - - · dff5c4ca0caf60b43598c14ca43b4e21c713957a
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47473567869/job/145545724374 · ci - · dff5c4ca0caf60b43598c14ca43b4e21c713957a

## Итог

Мост status line теперь лежит в Harness home: `statusLine`, который пишет worfy, запускает
`<harnessHome>/statusline-bridge.sh '<прежняя команда>'` (на Windows — `node '<harnessHome>/statusline-bridge.mjs' …`).
Приложение по-прежнему везёт оба файла в `Resources` и копирует их в Harness home прямо перед записью `statusLine`.
Без приложения копия в Harness home работает дальше: запускает прежнюю команду пользователя и пишет Limits только в
существующую папку данных.

- `src/main/harness/status-line.ts` — `placeBridge(source, home)`: копирует `.sh` и `.mjs` из `Resources` в Harness home,
  исполняемыми, через временный файл и rename; одинаковую копию не трогает, без любого из двух файлов не пишет ничего.
  `limitsBridgeState` получил `source`: «bridged» — только если `statusLine` запускает мост в Harness home и его файл на
  месте; файл пропал — снова предложение «Set up…», пока его можно скопировать из приложения.
- `src/main/harness/migrate/plan.ts`, `apply.ts` — новый `bridgeSource`; форма переноса предлагает строку status line,
  когда мост в Harness home есть или его можно скопировать; шаг `settings` сначала кладёт мост, потом переписывает путь.
  `statusLine`, который запускает мост внутри приложения (так писали прежние сборки), — «мост другой сборки» и
  переписывается на мост в Harness home с прежним аргументом; чужая команда без моста строки не получает.
- `src/main/first-run/checks.ts`, `actions.ts` — строка «Limits from terminal» видит мост в Harness home
  (`limitsBridgeSource`); «Set up…» кладёт мост и называет копирование в диалоге.
- `src/main/ipc/first-run.ts`, `src/main/ipc/harness-migration.ts` — путь моста `bridgeFile(platform, harnessHome())`,
  источник — `process.resourcesPath` (только в packaged-сборке). Этих файлов нет в «Где в коде», но без них путь не
  меняется: они строят путь моста. Для строки, действия и обновления при старте путь строит одна функция
  `limitsBridgeDeps()` в новом модуле `src/main/harness/status-line-app.ts` (там же `refreshLimitsBridge()`): у него нет
  побочных действий при импорте, поэтому `src/main/index.ts` импортирует его статически и вызывает
  `refreshLimitsBridge()` при старте, а `src/main/ipc/first-run.ts` по-прежнему грузится лениво, после `setBuildKind`
  (review, раунд 2: статический импорт `ipc/first-run` в `index.ts` читал папку данных Stable-копии в `pnpm dev`).
- Комментарии `scripts/statusline-bridge.*` и `electron-builder.yml`, страницы `docs/features/onboarding.md` и
  `docs/features/transcripts-and-usage.md` (английские) — о новом месте моста.
- Test-ы: `test/unit/statusline-harness-home.test.ts` (новый), `test/contract/statusline-bridge.test.ts` (песочница:
  «Set up…», `statusLine` на мост в Harness home, приложение удалено, status line печатает строку прежней команды),
  `test/contract/harness-migrate.test.ts` (перенос копирует мост и переписывает путь),
  `test/unit/first-run-windows.test.ts` (новый текст строки; мост ещё не в Harness home, но есть в приложении —
  «Set up…»). Review, раунд 1: test-ы `refreshBridge` (старая копия заменяется, одинаковая остаётся, чужой
  `statusLine` не трогается) и contract test настоящего wiring-а IPC (`planOptions()` и `limitsBridgeDeps()` при
  `isPackaged: true`) в `test/contract/harness-migrate.test.ts`. Review, раунд 2: `test/contract/main-status-line-wiring.test.ts`
  (старт `src/main/index.ts` с mock-ом `electron` вызывает `refreshLimitsBridge` один раз после регистрации IPC, а
  `ipc/first-run` вычисляется только после `setBuildKind`); второй «Set up…» обновляет старую копию.

Решено по ходу, где Ticket молчит:

- **Место в Harness home** — корень `~/.claude/worfy-harness/`, рядом с `plugin/`, а не внутри `plugin/`: копия
  plugin-а заменяется целиком при каждом Update, а мост должен жить и после удаления приложения. `.gitignore` Harness
  home (`/*`) эти файлы не берёт в историю.
- **Кто кладёт мост** — оба места, которые пишут `statusLine` (форма переноса и «Set up…»), с согласия пользователя.
  Installer Harness-а (`src/main/harness/install.ts`) мост не трогает.
- **Обновление копии после Update (review, раунд 1)** — при старте приложения, а не в installer-е:
  `refreshLimitsBridge()` (`src/main/harness/status-line-app.ts`), вызов в `src/main/index.ts` сразу после регистрации IPC,
  только в packaged-сборке. `refreshBridge` (`src/main/harness/status-line.ts`) заменяет копию в Harness home копией из
  `Resources`, только если `statusLine` пользователя запускает именно эту копию, файл на месте и его байты отличаются.
  Чужой `statusLine` и мост внутри приложения не трогаются, новая копия не создаётся, ошибка старт не валит. Файлы
  заменяются по одному: сбой между ними оставит новый `.sh` со старым `.mjs`; это безвредно — `.sh` принимает от `.mjs`
  только ответ `written`, иначе пишет Limits через jq, и следующий старт докопирует `.mjs`. Почему
  старт, а не installer: installer запускается только через диалог установки Harness-а, а копия моста нужна свежей при
  каждом Update; старт packaged-сборки после Update бывает всегда. «Set up…» на уже настроенной строке тоже обновляет
  копию и отвечает «The status line already runs the bridge in the Harness home».
- **Текст строки** «Limits from terminal»: OK — «statusLine runs the bridge in the Harness home»; мост внутри приложения
  или другой сборки — «statusLine runs a bridge other than the one in the Harness home»; файл моста пропал —
  «statusLine runs <путь>, which is missing».
- Неудачный перенос после шага `settings` возвращает `statusLine` через restore, а копию моста в Harness home оставляет:
  её ничто не запускает.
