# 01 — ADR о канале GitHub; manifest marketplace в корне репозитория, без версии в источнике

Type: task
Status: claimed 2026-12-06T13:08Z
PR: #2742
Branch: worfy-harness-standalone/01
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 01; «Решения по реализации» («Канал установки», «Версии в источнике
нет», «Обновление руками»); «Решения по test-ам» (шаг Ticket-а 01 в CI job); «Риски» (manifest в корне, установка из
клона); возражение 1 критика; истории 1, 2, 3, 18; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

До старта: trail этого Ticket-а получает `.github/workflows/ci.yml` отдельным docs PR-ом с отметкой `owner` (кнопка
«Allow verification change»): workflow CI — путь проверок, без такой записи его Subagent-у править нельзя, и `land` PR
не вольёт.

## Что происходит

- Plugin ставит только приложение: локальный marketplace `harness/.claude-plugin/marketplace.json` (`source "./"`)
  приложение копирует в `~/.claude/worfy-harness/plugin`. ADR-0040
  (`docs/adr/0040-harness-delivery-local-marketplace.md`) отклонил marketplace на GitHub: «нужны сеть и доступ к
  private-репозиторию». Репозиторий публичный с 2026-10-28.
- В корне репозитория manifest-а marketplace нет. Поля `version` в `harness/.claude-plugin/plugin.json` уже нет — так
  и остаётся (возражение 1 критика).
- CI job «Harness без приложения» заводит Ticket 02 той же Wave.

## Что строить

1. **Проверка на чистой папке Claude Code** (`HOME` и `CLAUDE_CONFIG_DIR` во временной папке — правило Ticket-ов, которые
   пишут в `~/.claude`): поддерживает ли Claude Code manifest в корне, который указывает на подпапку `harness/`. Если
   нет — запасной путь из «Рисков» spec-а (`extraKnownMarketplaces` с полем `path` или отдельный репозиторий), и выбор
   записывается в ADR.
2. **Новый ADR** (номер — по правилу ADR Project-а): канал GitHub, marketplace `worfy-harness` из корня публичного
   репозитория, версия — SHA коммита, обновление руками и как включить auto-update, установка из клона — для
   разработки. Он снимает довод ADR-0040; локальный marketplace приложения остаётся как есть.
3. **Manifest marketplace в корне** — `.claude-plugin/marketplace.json`, указывает на `harness/`, без поля `version`.
4. **Шаг CI job-а Ticket-а 02:** установка plugin-а через manifest в корне. Если job Ticket-а 02 ещё не влит, Ticket
   01 добавляет шаг после его merge (rebase на `main`).
5. Удаление plugin-а командой Claude Code не оставляет записей в настройках Claude Code.

## Где в коде

- `.claude-plugin/marketplace.json` — новый manifest в корне
- `harness/.claude-plugin/marketplace.json` — локальный marketplace приложения (не меняется)
- `harness/.claude-plugin/plugin.json` — без `version` (не меняется)
- `docs/adr/0040-harness-delivery-local-marketplace.md` — ссылка на новый ADR
- `.github/workflows/ci.yml` — шаг установки plugin-а через manifest в корне в job-е «Harness без приложения»
- `docs/adr/` — новый ADR о канале GitHub

## Готово, когда

- [ ] В чистой временной папке Claude Code plugin ставится из папки репозитория через manifest в корне, обновляется и
      удаляется командами `claude plugin`; после удаления в настройках Claude Code нет записей `worfy-harness`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-github-marketplace.test.ts` exit 0 · mac - · 0f9a72e4c1e3981db9c69b1daac48063dfe63efc
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-github-marketplace.test.ts` exit 0 · mac - · d6277210c5ed48bf3f2ae5027c01cecc51be8f9d
  - evidence: review pass · PR #2671 · - - · 87cf3b23508a59cfe70d0c286fbb60354bd76808
- [ ] Новый ADR влит; ADR-0040 ссылается на него.
  - evidence: review pass · PR #2671 · - - · 87cf3b23508a59cfe70d0c286fbb60354bd76808
- [ ] Шаг установки через manifest в корне есть в CI job «Harness без приложения» и зелёный на Linux, macOS и Windows.
  - evidence: review pass · PR #2671 · - - · 87cf3b23508a59cfe70d0c286fbb60354bd76808
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47509399629/job/145644969688 · ci - · 87cf3b23508a59cfe70d0c286fbb60354bd76808

## Итог

Корень репозитория — marketplace Claude Code `worfy-harness`: `.claude-plugin/marketplace.json`, один plugin `worfy`,
`"source": "./harness"`, без `version`. Без приложения Harness ставится командами
`claude plugin marketplace add IDSAD-XL/worfy` и `claude plugin install worfy@worfy-harness --scope user`; версия —
SHA commit-а (12 знаков). Решение и команды обновления, auto-update и удаления — в
[ADR-0122](../../../docs/adr/0122-harness-github-marketplace-channel.md); ADR-0040 ссылается на него датированной
поправкой.

- `.claude-plugin/marketplace.json` — новый manifest. Локальный marketplace приложения
  (`harness/.claude-plugin/marketplace.json`, `source "./"`) и `harness/.claude-plugin/plugin.json` не менялись.
- `docs/adr/0122-harness-github-marketplace-channel.md` — новый ADR; `docs/adr/0040-…` — раздел `## Amendments`,
  запись 2026-12-05.
- `test/contract/harness-github-marketplace.test.ts` (новый). Первая часть читает manifest-ы: имя, источник, нет
  `version` ни в корне, ни в `plugin.json`, локальный marketplace приложения прежний. Вторая запускает бинарь Claude
  Code из пакета SDK в песочнице (`HOME`, `CLAUDE_CONFIG_DIR`, на Windows `USERPROFILE`/`APPDATA`/`TEMP` — во временной
  папке; сеть закрыта proxy на закрытый порт): установка из этого checkout-а — exit 0, plugin включён, версия — начало
  SHA `HEAD`; удаление и `marketplace remove` — exit 0, в `settings.json`, `plugins/known_marketplaces.json`,
  `plugins/installed_plugins.json` нет `worfy-harness`; повторная установка проходит. Отдельный случай — маленький
  git-репозиторий с тем же manifest-ом: после второго commit-а `marketplace update` и `plugin update` дают версию —
  SHA второго commit-а. Test идёт на всех трёх ОС в обычном `pnpm test` (Linux, macOS, Windows в CI).
- Красный до manifest-а: без `.claude-plugin/` в корне 3 из 5 test-ов падают (ENOENT и exit 1 у `marketplace add`); раунд 1 ревью — test локального marketplace приложения теперь требует и отсутствия `version` в записи plugin-а (mutant с `"version": "9.9.9"` был зелёным, стал красным).
- Mutation testing, 4 mutant-а, все красные: `source "./"` вместо `"./harness"` (2 test-а), `"version": "1.0.0"` в
  записи plugin-а (3), имя marketplace `worfy-gh` (3), `"version": "0.4.0"` в `harness/.claude-plugin/plugin.json`
  (3). После возврата — 5 из 5 зелёные.

Решено по ходу, где Ticket молчит:

- **Проверка пункта 1 — test, а не разовый опыт руками.** Test запускает бинарь Claude Code из пакета SDK (как
  существующий `test/contract/harness-install.test.ts`), а не `claude` из PATH: он есть на каждом runner-е CI без входа
  и без сети. Установка с GitHub по сети не проверялась — её проверяет приёмка владельца, Ticket 10.
- **«Нет записей в настройках»** — это `settings.json` и записи `plugins/known_marketplaces.json`,
  `plugins/installed_plugins.json`. Вне них после удаления остаются: копия в `plugins/cache/` (Claude Code удаляет её
  сам через 14 дней), `"declinedPlugins": ["worfy@worfy-harness"]` в `.claude.json` (запись об отказе) и неотправленная
  telemetry. Test держит именно этот список: появится новый след — test покраснеет. Повторной установке запись об
  отказе не мешает.
- **Бинарю не нужен `git` в PATH**: test прошёл и с пустым `PATH` (временная правка, снята) — значит, на Windows, где
  test даёт только `System32`, версия-SHA тоже считается.
- **Шаг CI job-а (пункт 4 «Что строить») не сделан**: job «Harness без приложения» заводит Ticket 02, он не влит
  (`Status: open`, ветки нет). По тексту Ticket-а шаг добавляется после merge Ticket-а 02, rebase на `main`;
  `.github/workflows/ci.yml` в этом PR не меняется. Пункт 3 «Готово, когда» открыт до того.
- Пункт 2 «Готово, когда» («ADR влит») станет верным с merge этого PR.

### Второй PR: установка через manifest в корне в CI job-е (пункт 3), 2026-12-06

Job `harness-standalone` из Ticket-а 02 влит, но ставил plugin через `harness/.claude-plugin`: шаг вызывает
`check.sh harness "$WORK"`, и `claude plugin marketplace add` получает папку `harness/`, а не корень.

- **Выбор — передать скрипту корень, а не второй шаг.** `check.sh` принимает «папку marketplace»: корень репозитория
  (manifest `.claude-plugin/marketplace.json`, plugin `worfy` → `./harness`) или сам `harness/`. Папку без
  `.claude-plugin/marketplace.json` скрипт отвергает с понятной строкой. Второй шаг значил бы вторую установку,
  второй проект и второй gate fast в том же job-е (минуты на трёх ОС) ради проверки, которую даёт замена одного
  аргумента; путь через `harness/` остаётся в обычном `pnpm test` — случай `harness/` в
  `test/contract/harness-standalone.test.ts` (со stand-in `claude`).
- **Test.** В `test/contract/harness-standalone.test.ts` stand-in `claude` теперь идёт по полю `source` записи
  `worfy` (как Claude Code), зелёный случай идёт и через корень, и через `harness/`; два новых красных случая —
  папка без manifest-а и manifest с `"source": "./"`. Новый случай с бинарём Claude Code из пакета SDK, без сети
  (proxy на закрытый порт), гоняет `check.sh` с корнем репозитория, как job: exit 0, `[gate] green (fast)`, строка
  `demo 0/1`; в `known_marketplaces.json` marketplace — корень репозитория, установленная копия — `harness/`
  (есть `hooks/gate.mjs`, нет `harness/` и `src/`).
- **Строку в `.github/workflows/ci.yml` этот PR не меняет: guard hook её не дал.** Ветка
  `worfy-harness-standalone/01-ci-root` не по шаблону `<epic>/<NN>`, а ветка `worfy-harness-standalone/01` занята
  worktree-ем прошлого PR. Нужная правка — шаг «Install the plugin, connect the practice project, run gate fast and
  epic-status»: `check.sh harness "$WORK"` → `check.sh . "$WORK"`, и та же строка в ожидании
  `test/contract/ci-workflow.test.ts` (`runs('harness-standalone')`). Пункт 3 «Готово, когда» открыт до этой правки
  и зелёного job-а на Linux, macOS и Windows.
- Mutant-ы, оба красные: проверка manifest-а в `check.sh` снята (`|| true`) — красный случай «папка без
  manifest-а»; `marketplace add "$SOURCE/harness"` вместо корня — красный случай с бинарём SDK (marketplace не
  корень).
