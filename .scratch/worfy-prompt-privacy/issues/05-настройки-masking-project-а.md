# 05 — Настройки Masking Project-а: уровень, категории, режим, свой список слов

Type: task
Status: open
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», строка 5; «Решения по реализации» → «Таблица и настройки»; решение владельца
Q4 и третий раунд (Masking выключен по умолчанию до последнего Ticket-а); решение советника 6; истории 12, 13, 15, 16;
«Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Настройки Project-а лежат в личных настройках worfy, в `<папка данных Project-а>/settings.json`
  (`src/main/projects/settings.ts`; схема — `src/shared/projects/action-templates.ts`), не в репозитории. Окно настроек
  Project-а — `src/renderer/shell/ProjectSettings.tsx`.
- Ticket 01 даёт уровни, категории и режимы движка; Ticket 04 — хранилище своего списка слов в файле 0600.

## Что строить

1. **Настройки Masking в настройках Project-а:** уровень (Off, Secrets, Secrets + contacts, All personal), категории
   поверх уровня, режим Mask или Detect only. **По умолчанию Masking выключен** — и у новых Project-ов, и у
   подключённых; Ticket 09 включает «Secrets».
2. **Свой список слов Project-а** — клиенты, компании, проекты, внутренние хосты — правится в окне настроек Project-а,
   а хранится в хранилище Ticket-а 04, не в `settings.json`.
3. Канал чтения настроек для main (`Session.send`, Ticket 03) и renderer (поле ввода, Ticket 06). Список слов в
   открытом виде идёт только каналом с меткой `local`.

## Где в коде

- `src/shared/projects/action-templates.ts` — схема и умолчания настроек Project-а
- `src/main/projects/settings.ts` — чтение, запись и миграция настроек
- `src/renderer/shell/ProjectSettings.tsx` — окно настроек Project-а
- `src/shared/ipc/projects.ts` — каналы настроек Project-а
- `test/contract/masking-settings.test.ts` — новый contract test

## Готово, когда

- [ ] Contract test: у нового и у уже подключённого Project-а Masking выключен; уровень, категории и режим
      записываются и читаются после перезапуска.
- [ ] Contract test: свой список слов не попадает в `settings.json` Project-а; канал, который отдаёт его в открытом
      виде, помечен `local`.
- [ ] Unit test окна настроек: ползунок уровня, переключатели категорий, Detect only и список слов меняют настройку.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
