# 0122 — Канал GitHub для Harness: marketplace `worfy-harness` из корня публичного репозитория, версия — SHA commit-а
Дата: 2026-12-05. Статус: принят.

Epic `worfy-harness-standalone` («Harness полноценно без приложения»), Ticket 01; spec —
[`.scratch/worfy-harness-standalone/spec.md`](../../.scratch/worfy-harness-standalone/spec.md), принят владельцем
2026-11-09; критика —
[`docs/product/critic/worfy-harness-standalone-2026-11-09.md`](../product/critic/worfy-harness-standalone-2026-11-09.md),
возражение 1 (версии в источнике нет) принято владельцем.

**Контекст.**

- Сегодня Harness ставит только приложение: оно копирует `harness/` своей версии в `~/.claude/worfy-harness/plugin/`,
  регистрирует эту папку как локальный marketplace `worfy-harness` (`harness/.claude-plugin/marketplace.json`,
  `source "./"`) и ставит plugin `worfy` в область пользователя ([ADR-0040](0040-harness-delivery-local-marketplace.md),
  пункт 1). Человек без приложения — в терминале, в Claude Desktop, на Linux — Harness одной командой Claude Code не
  поставит.
- ADR-0040 отклонил marketplace на GitHub доводом «нужны сеть и доступ к private-репозиторию, а HEAD marketplace уходит
  вперёд установленного `.app`». Репозиторий `IDSAD-XL/worfy` публичный с 2026-10-28: доступа больше не нужно, а сеть
  нужна только тому, кто сам выбрал установку с GitHub.
- Поля `version` в `harness/.claude-plugin/plugin.json` нет: строку `<semver>+<SHA>` пишет только сборка приложения в
  свою копию (ADR-0040, пункт 4). Для Git-marketplace без `version` Claude Code берёт версией SHA commit-а, сокращённый
  до 12 знаков, и обновляет plugin, когда SHA меняется (документация Claude Code, «Plugin loading reference», раздел
  «How Claude Code computes the version»). Закреплённая версия держала бы всех пользователей канала на одной копии,
  пока её не поднимут руками.
- Для marketplace не от Anthropic auto-update по умолчанию выключен (там же, «When auto-update runs»).

**Проверка опытом (Ticket 01, 2026-12-05).** Бинарь Claude Code из пакета SDK (`@anthropic-ai/claude-agent-sdk`
0.3.332) в песочнице: `HOME` и `CLAUDE_CONFIG_DIR` во временной папке, сеть закрыта (proxy на закрытый порт), test
[`test/contract/harness-github-marketplace.test.ts`](../../test/contract/harness-github-marketplace.test.ts).

- Manifest в корне репозитория, у которого plugin — подпапка (`"source": "./harness"`), Claude Code поддерживает:
  `claude plugin marketplace add <папка клона>` и `claude plugin install worfy@worfy-harness --scope user` — exit 0,
  `claude plugin list --json` показывает `worfy@worfy-harness`, включён, версия — первые 12 знаков SHA `HEAD` клона.
  Запасной путь из «Рисков» spec-а (`extraKnownMarketplaces` с полем `path` или отдельный репозиторий) не нужен.
- Обновление: после нового commit-а `claude plugin marketplace update worfy-harness` и
  `claude plugin update worfy@worfy-harness --scope user` — exit 0, версия — SHA нового commit-а.
- Удаление: `claude plugin uninstall worfy@worfy-harness --scope user` и `claude plugin marketplace remove worfy-harness`
  — exit 0. После них `worfy-harness` нет ни в `settings.json` (ни в `enabledPlugins`, ни в `extraKnownMarketplaces`),
  ни в `plugins/known_marketplaces.json`, ни в `plugins/installed_plugins.json`. Остаются три следа вне настроек:
  копия в `plugins/cache/` (Claude Code помечает её и удаляет сам через 14 дней, пока стоит хоть один plugin), строка
  `"declinedPlugins": ["worfy@worfy-harness"]` в `.claude.json` (запись «пользователь отказался», чтобы plugin больше не
  предлагали) и неотправленная telemetry. Повторная установка после этого проходит: запись об отказе ей не мешает.
- Бинарю не нужен `git` в `PATH`: тот же test проходит с пустым `PATH` (на Windows test даёт только `System32`).
- Установка с GitHub (`IDSAD-XL/worfy`) сетью в test-е не проверялась: test-ы сеть не трогают. Её проверяет приёмка
  владельца, Ticket 10 Epic-а.

**Решение.**

1. **Канал — публичный репозиторий worfy.** В корне репозитория лежит manifest marketplace
   `.claude-plugin/marketplace.json`: marketplace `worfy-harness`, один plugin `worfy`, `"source": "./harness"`.
   Установка без приложения — две команды Claude Code:

   ```
   claude plugin marketplace add IDSAD-XL/worfy
   claude plugin install worfy@worfy-harness --scope user
   ```

   Имя marketplace то же, что у локального marketplace приложения: у пользователя может быть только один
   `worfy-harness`, и skills, agents и скрипты зовутся одинаково (`/worfy:epic-wave`, `worfy:implementer`) при любом
   канале. Что делает установщик приложения, найдя `worfy-harness` с другим источником, решает Ticket 06 Epic-а. Сам
   Claude Code не спрашивает: `claude plugin marketplace add <корень репозитория>` у человека, у которого стоит
   локальный marketplace приложения, молча переводит запись `worfy-harness` на новый источник (exit 0, сообщение «was
   already added from dir:…/harness and now points at dir:…»).
2. **Версии в источнике нет.** Ни manifest в корне, ни запись plugin-а в нём, ни `harness/.claude-plugin/plugin.json`
   не несут поля `version`. Версия у пользователя канала — SHA commit-а (12 знаков), и каждый commit `main` доходит до
   него при следующем обновлении. Правила версий приложения (ADR-0040, пункт 4, и его поправка 2026-11-11) не
   меняются: сборка по-прежнему пишет `<semver>+<SHA>` в свою копию.
3. **Обновление руками.** Команды обновления:

   ```
   claude plugin marketplace update worfy-harness
   claude plugin update worfy@worfy-harness --scope user
   ```

   Auto-update для этого marketplace выключен по умолчанию; его включают переключателем в `/plugin` → **Marketplaces**
   или полем `"autoUpdate": true` у записи `worfy-harness` в `extraKnownMarketplaces` файла `~/.claude/settings.json`.
   Переменные `DISABLE_AUTOUPDATER`, `DISABLE_UPDATES` и `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` выключают его
   целиком, если не задан `FORCE_AUTOUPDATE_PLUGINS=1`.
4. **Удаление** — `claude plugin uninstall worfy@worfy-harness --scope user` и
   `claude plugin marketplace remove worfy-harness`. Настройки Claude Code после них `worfy-harness` не называют; следы
   вне настроек — те, что перечислены в проверке опытом. Папку `~/.claude/worfy-harness/` (Profile-ы, реестр gate)
   команды Claude Code не трогают, как и при удалении приложения (ADR-0040, «Последствия»).
5. **Установка из клона — для разработки.** `claude plugin marketplace add <путь к клону>` ставит Harness с текущего
   commit-а клона, версия — его SHA. Это путь разработчика worfy для проверки правок `harness/`; инструкция для людей
   ведёт на канал GitHub (риск spec-а: клон грузит Harness с той ветки, на которой стоит).
6. **Локальный marketplace приложения остаётся как есть**: `harness/.claude-plugin/marketplace.json` с `source "./"`,
   копия в `~/.claude/worfy-harness/plugin/`, inline plugin у Session-ов worfy (ADR-0040, пункты 1 и 2).

**Что меняется в прежних ADR.**

- ADR-0040: довод против marketplace на GitHub («нужны сеть и доступ к private-репозиторию») снят — репозиторий
  публичный, сеть нужна только выбравшему этот канал. Второй довод («HEAD marketplace уходит вперёд установленного
  `.app`») к каналу GitHub не относится: он для людей без приложения, у них нет `.app`, с которым версия могла бы
  разойтись. Доставка Harness приложением по ADR-0040 не меняется.
- ADR-0019 (Harness — plugin Claude Code, его ставит worfy): вторым источником установки становится канал GitHub для
  тех, у кого приложения нет. Правило ADR-0019 «версия одна с приложением, отдельных релизов Harness нет» на этом
  канале не действует: версия — SHA commit-а `main`, без приложения и его версии. У Harness, который ставит
  приложение, версия прежняя — `<semver>+<SHA>` сборки.

**Последствия.**

- Пользователь канала GitHub получает каждый commit `main` в `harness/`, без выпусков и без подъёма версии; закрепиться
  на копии он может, не обновляя plugin.
- Каталог marketplace с GitHub — клон всего репозитория worfy в `~/.claude/plugins/marketplaces/worfy-harness/`, не
  только `harness/`. В кеш plugin-а копируется только `harness/`.
- Manifest в корне живёт рядом с локальным marketplace приложения: правка списка plugin-ов или имени marketplace идёт в
  оба файла. Test Ticket-а 01 держит имя, источник и отсутствие версии в обоих.
- Канал виден всем, кто откроет публичный репозиторий, до решения владельца по лицензии (риск spec-а); объявления
  режима незнакомым людям нет — строка в README ждёт того решения.
- Шаг CI job-а «Harness без приложения» (установка через manifest в корне на Linux, macOS и Windows) добавляется после
  merge Ticket-а 02, который заводит этот job.

## Considered Options

- **Manifest marketplace в корне публичного репозитория, plugin — подпапка `harness/`, без версии** (выбрано). Одна
  команда `marketplace add IDSAD-XL/worfy`, тот же репозиторий, те же PR и CI; опыт показал, что Claude Code ставит
  plugin из подпапки.
- **Запись `extraKnownMarketplaces` с полем `path` в настройках пользователя.** Отвергнуто: нужен, только если manifest
  в корне не работает, а он работает; человеку пришлось бы править `settings.json` руками.
- **Отдельный репозиторий только с Harness.** Отвергнуто: второй репозиторий надо синхронизировать с `harness/` на
  каждом commit-е, а PR Harness-а и его CI (gate, shell-test-ы) живут здесь.
- **Поле `version` в источнике (например, semver приложения).** Отвергнуто возражением 1 критика, принятым владельцем:
  все пользователи канала сидели бы на одной копии до подъёма строки руками, а сборка приложения и так пишет свою
  версию в копию.
- **Auto-update включён в manifest.** Не выбрано: документация Claude Code называет местами этой настройки только
  запись в `extraKnownMarketplaces` настроек и переключатель `/plugin` (он пишет `known_marketplaces.json`), manifest
  marketplace среди них нет; включение остаётся выбором пользователя.

## Amendments

- 2026-12-09 — **marketplace и plugin Harness — в каждой папке Vendor account-а** (Epic `worfy-accounts`, Ticket 10).
  Установка и обновление Harness (`src/main/harness/install.ts`) идут в папку Claude Code процесса worfy и в каждую
  папку аккаунта Claude Code из списка Machine: те же команды `claude plugin marketplace add` и `claude plugin install`
  с `CLAUDE_CONFIG_DIR` этой папки, поэтому marketplace и plugin записаны в `settings.json` каждой папки. Источник
  marketplace один — копия Harness в `~/.claude/worfy-harness/plugin`: папка данных Harness остаётся одна на Machine
  (ADR-0040), от `CLAUDE_CONFIG_DIR` она не зависит. Пока в папке аккаунта Harness нет, статус Harness — «outdated»,
  и установка после Update проходит и по ней. Папку аккаунта, где Harness поставлен руками, worfy не трогает.
