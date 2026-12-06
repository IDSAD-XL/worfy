# 06 — Installer приложения узнаёт чужой marketplace `worfy-harness`

Type: task
Status: done 2026-12-05T17:35Z
PR: #2681
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», строка 06; «Решения по реализации» («Одно имя marketplace», «Версии в
источнике нет» — случай «версия не из сборки приложения»); «Решения по test-ам» (unit test-ы на чужой marketplace);
«Риски» (имя `worfy-harness` занято); истории 16, 18; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `src/main/harness/install.ts` вызывает `marketplace list --json` только чтобы найти marketplace зависимостей
  `claude-plugins-official`. Откуда добавлен `worfy-harness`, он не проверяет и ставит свой локальный marketplace
  поверх.
- Ticket 01 даёт второй источник того же имени — канал GitHub; разработчик worfy может поставить и из клона. Два
  включённых plugin-а с одним именем из разных marketplace ломают hooks одного из них.
- Ticket-ы, которые пишут в `~/.claude`, проверяются в песочнице: `HOME` и `CLAUDE_CONFIG_DIR` во временной папке.

## Что строить

1. Installer, найдя marketplace `worfy-harness` с другим источником (GitHub или клон), **не перезаписывает молча**:
   строка Harness в First run показывает выбор (заменить на версию приложения или оставить ручную установку) и пишет его
   в log.
2. Plugin, версия которого не из сборки приложения (SHA коммита канала GitHub), не считается сломанной установкой.
3. Свой локальный marketplace installer ставит как раньше.

## Где в коде

- `src/main/harness/install.ts` — проверка источника `worfy-harness`
- `src/main/first-run/harness-claude.ts`, `src/main/first-run/harness-row.ts` — строка Harness с выбором
- `src/main/ipc/harness.ts` — канал выбора
- `test/contract/harness-install.test.ts` — случаи чужого marketplace

## Готово, когда

- [ ] Contract test в песочнице: marketplace `worfy-harness` из источника GitHub или из клона не перезаписан; строка
      Harness показывает выбор; запись в log есть.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/harness-foreign-marketplace.test.ts test/contract/harness-install.test.ts` exit 0 · mac - · 8de53645bb1bbf94923120bae99ebed6ac488196
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/harness-foreign-marketplace.test.ts test/contract/harness-install.test.ts test/contract/update-harness.test.ts` exit 0 · mac - · 762b869f0c5fc343824c80b56ab19c4a00dd287e
  - evidence: review pass · PR #2681 · - - · b6a2f81de63361b9ace0e948d3435e76cd526e0d
- [ ] Contract test: выбор «заменить» ставит локальный marketplace приложения; «оставить» ничего не меняет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/harness-foreign-marketplace.test.ts test/contract/harness-install.test.ts` exit 0 · mac - · 8de53645bb1bbf94923120bae99ebed6ac488196
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/harness-foreign-marketplace.test.ts test/contract/harness-install.test.ts test/contract/update-harness.test.ts` exit 0 · mac - · 762b869f0c5fc343824c80b56ab19c4a00dd287e
  - evidence: review pass · PR #2681 · - - · b6a2f81de63361b9ace0e948d3435e76cd526e0d
- [ ] Unit test: версия-SHA канала GitHub не даёт строке Harness состояния сломанной установки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/harness-foreign-marketplace.test.ts test/contract/harness-install.test.ts` exit 0 · mac - · 8de53645bb1bbf94923120bae99ebed6ac488196
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/harness-foreign-marketplace.test.ts test/contract/harness-install.test.ts test/contract/update-harness.test.ts` exit 0 · mac - · 762b869f0c5fc343824c80b56ab19c4a00dd287e
  - evidence: review pass · PR #2681 · - - · b6a2f81de63361b9ace0e948d3435e76cd526e0d
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47544212398/job/145762517511 · ci - · b6a2f81de63361b9ace0e948d3435e76cd526e0d

## Итог

Installer приложения узнаёт Harness, поставленный руками — с GitHub (ADR-0122) или из клона, — и не заменяет его
молча. Когда `plugin list` показывает `worfy@worfy-harness` с версией не вида `<semver>+<SHA>`, installer читает
`claude plugin marketplace list --json`; источник, отличный от `<harnessHome>/plugin`, — ручная установка. Состояние —
`installed` с полем `source`, строка «Harness plugin» First run — `ok`, «`<SHA>` from GitHub IDSAD-XL/worfy» с
подсказкой «Keep it as it is, or Replace…» и кнопкой Replace. Replace идёт через диалог согласия: Cancel оставляет
установку как есть и ничего не пишет; согласие — `claude plugin marketplace add <harnessHome>/plugin` (Claude Code
переводит то же имя на новый источник) и `claude plugin update worfy@worfy-harness --scope user`, плюс копия, если её
нет. Источник и выбор — строки `[harness] …` в log (`console.info`).

- `src/main/harness/install.ts` — `foreignSourceOf`, общее чтение marketplace list (оно же для зависимостей), поле
  `foreign` в фактах и плане, состояние, план и текст диалога для ручной установки, строки log.
- `src/shared/ipc/harness.ts` — необязательное `source` у состояния `installed`.
- `src/main/first-run/checks.ts` — строка Harness для ручной установки.
- `docs/features/harness.md` (раздел «A Harness installed by hand»), `docs/features/onboarding.md` (строка таблицы).
- Test-ы: `test/unit/harness-foreign-marketplace.test.ts` (новый) — строка ok с Replace для SHA, dev run без кнопки,
  disabled — warn, `foreignSourceOf` для каждого вида источника и пути в другом регистре на Windows.
  `test/contract/harness-install.test.ts` — stub печатает marketplace list в формате Claude Code (`source`, `repo`,
  `path`); 7 новых случаев (GitHub поверх копии приложения: состояние, строка, log; Keep — ни одной записи, marketplace,
  версия, папка и `settings.json` прежние; Replace — marketplace на копии, версия сборки; клон без папки приложения;
  без записи marketplace — ни одной команды; SHA из своей папки — прежний отказ; непрочитанный marketplace list —
  прежний отказ, не замена) и случай с бинарём Claude Code пакета SDK (macOS и Windows): клон в git-репозитории,
  `marketplace add` и `install` руками, затем installer — состояние называет папку клона, Keep ничего не меняет,
  Replace переводит marketplace на копию с версией сборки.
- Красный до кода: 10 test-ов из 108 в этих двух файлах (exit 1); после — 108 из 108 (exit 0).
- Mutation testing, 6 mutant-ов, все красные: `refusal()` сравнивает и plugin ручной установки (3 test-а); план без
  `marketplace add` (4, включая бинарь SDK); Keep не пишется в log (1); нет чтения `known_marketplaces.json` (2,
  включая бинарь SDK); строка `fail` вместо `ok` и своя папка, считанная чужой (вместе 7).

Решено по ходу, где Ticket молчит:

- **Когда читать источник.** Только когда версия в `plugin list` — не версия сборки (или её нет): своя установка
  по-прежнему стоит одну команду `plugin list`. Marketplace, переведённый на клон без `plugin update` (в списке ещё
  версия сборки), не узнаётся — такой plugin installer обновит из клона.
- **Без папки приложения** состояние запускает `claude`, только если `plugins/known_marketplaces.json` в Claude home
  называет `worfy-harness` (чтение одного файла). Иначе пользователь канала GitHub, поставивший приложение, видел бы
  «not installed», а после «оставить» — снова «not installed». Что настоящий Claude Code пишет этот файл с таким
  ключом, проверяет test с бинарём SDK (mutant 4 красный и там).
- **Строка — `ok`, не `warn`.** Ручная установка — законный выбор; `warn` держал бы пункт в Waits после «оставить».
  Выбор «оставить» не запоминается: строка остаётся `ok` с кнопкой Replace.
- **Выбор — в диалоге согласия, без нового канала IPC.** «Заменить» — действие `harness-install` (кнопка Replace) и
  диалог; «оставить» — Cancel в нём, что диалог и говорит. `src/main/ipc/harness.ts`, `harness-claude.ts` и
  `harness-row.ts` из «Где в коде» не менялись: строку Harness строит `harness()` в `src/main/first-run/checks.ts`, его
  в списке нет; там же поле `source` в `src/shared/ipc/harness.ts`.
- **Version chip** в footer показывает `Harness <SHA>` без кнопки и без источника: renderer не менялся.
- **Зависимости сборки** к plugin-у ручной установки не относятся; ошибкой остаётся только то, что Claude Code сам
  называет в `errors`.
- Перевод `docs/features/ru/` не правился (правило ADR-0088 в rules.md).

Review, раунд 1 (REJECTED, две находки medium):

- **Marketplace, добавленный руками без plugin-а.** Если plugin не стоит, а `known_marketplaces.json` называет
  `worfy-harness`, installer тоже читает marketplace list. Чужой источник даёт `not-installed` с `source`. Строка —
  `fail`, «not installed, the marketplace from <источник>», с командой установки из него и Replace. План называет
  источник (`plan.foreign`, диалог Replace), Cancel ничего не пишет. Установка после Update
  (`src/main/update/harness-after-update.ts`, файла нет в «Где в коде», правка — по находке) над таким marketplace
  ничего не ставит (новый исход `kept`) и отвечает «нет» плану с `foreign`, появившимся между чтением и установкой.
  Строка log о Cancel теперь «kept … not replaced without the user's consent»: её же пишет и установка после Update.
- **Запись без `worfy-harness`** (только `claude-plugins-official`) — test ждёт ни одной команды `claude`.
- Низкие: test-ы на ссылку на папку копии (realpath), на `errors` ручной установки; в `harness.md` фраза об отказе
  относится к случаю с папкой. Не сделано: `known_marketplaces.json` читается из `claudeHome()`, а не из
  `CLAUDE_CONFIG_DIR` (как и всё, что installer читает в Claude home); кнопка диалога First run — «Confirm».
- Мутанты раунда, все красные: без чтения списка при `entry === null` (2 test-а, включая бинарь SDK);
  `Object.hasOwn(...)` → `true` (1); без исхода `kept` (1); согласие после Update на любой план (1); сравнение без
  realpath (1); `errors` не проверяются (1).

Review, раунд 2 (REJECTED, одна строка):

- `docs/features/harness.md` цитирует строку log так, как её пишет код: `kept … not replaced without the user's
  consent`. В `docs/features/onboarding.md` этой цитаты нет.
- Установка после Update при ошибке шага `plugin list` возвращает `failed` с toast-ом, а не `current` молча. Test —
  в `test/contract/update-harness.test.ts`; мутант (ветка не срабатывает) — красный.
