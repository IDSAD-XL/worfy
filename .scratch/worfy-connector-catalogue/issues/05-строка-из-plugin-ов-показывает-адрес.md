# 05: Строка из plugin-ов показывает адрес сервера (атрибуция, spec п. 4)

Type: bug
Status: done 2026-12-12T18:37Z
PR: #2882
Branch: worfy-connector-catalogue/05
Blocked by: None — can start immediately
Source: Orchestrator 2026-12-12, review PR #2880 (ticket 04, verdict 2880-r1): spec «Решение», п. 4 («Атрибуция»)
требует, чтобы строка показывала имя, адрес и описание без правок, со ссылкой на plugin; ticket 03 (#2878) показывает
только имя, описание и пометку.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Строка каталога в окне Add integration (`src/renderer/integrations/AddIntegrationDialog.tsx:185-205`) выводит
  `entry.name`, `entry.hint` и пометку «from Claude plugins». Форма после выбора строки (`:365`) — только `hint`.
- Адрес сервера (`server.url`) в renderer-е используется только в `hostOf` (`src/renderer/integrations/model.ts:174`)
  для отсева по host-у; пользователь его не видит.
- Spec п. 4: описания авторов plugin-ов показываются без правок, и строка показывает адрес — чтобы было видно, куда
  worfy будет ходить, и чтобы атрибуция была полной.

## Что строить

1. Строка из plugin-ов в окне Add integration показывает адрес сервера (host или полный URL — решение агента, в
   «Итог»), не ломая поиск и группы.
2. Форма после выбора строки из plugin-ов показывает полный адрес рядом с «Plugin page».
3. Строки проверенного каталога worfy не меняются.
4. Английская страница `docs/features/integrations.md` говорит, где виден адрес (только английская, ADR-0088).

## Где в коде

- `src/renderer/integrations/AddIntegrationDialog.tsx`, `src/renderer/integrations/model.ts`,
  `src/renderer/integrations/integrations.css`
- `test/unit/add-integration-dialog.test.tsx`
- `docs/features/integrations.md`

## Готово, когда

- [ ] Unit test: строка и форма из plugin-ов показывают адрес; строка проверенного каталога — как раньше. Красный до
      правки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/add-integration-dialog.test.tsx test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx test/unit/integrations-catalogue.test.ts test/unit/project-settings-shell.test.tsx` exit 0 · mac - · 774c8457681d6af18bd84bbf8e33c1a3563a5716
  - evidence: review pass · PR #2882 · - - · aa73ddfd6c15450982fb6f6e3aa4f66c691bc2bd
- [ ] Страница функции говорит, где виден адрес.
  - evidence: commit pass · worfy-connector-catalogue/05: a row from Claude plugins shows its server's address · - - · 774c8457681d6af18bd84bbf8e33c1a3563a5716
  - evidence: review pass · PR #2882 · - - · aa73ddfd6c15450982fb6f6e3aa4f66c691bc2bd
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/49009735196/job/150749520354 · ci - · aa73ddfd6c15450982fb6f6e3aa4f66c691bc2bd

## Итог

- Сначала падающие: два новых unit test-а в `test/unit/add-integration-dialog.test.tsx` — красные до правки, после —
  зелёные. Три mutant-а, каждый красный: `pluginAddress` без условия на источник (адрес у строк worfy); строка без адреса;
  адрес в форме только при входе по token-у.
- Строка из plugin-ов в окне Add integration показывает под описанием полный адрес сервера, как его записал plugin
  (`server.url`), в одну строку с «…» на конце длинного; полный — в атрибуте `title`. Выбран полный URL, а не host: spec,
  «Решения советника без владельца», п. 4, требует адрес без правок, а host — уже правка. Поиск по адресу не ищет, группы
  и отсев по host-у прежние.
- Форма строки из plugin-ов показывает под описанием «Server: <полный адрес> · Plugin page» при любом способе входа, и
  при OAuth тоже. Кнопка «Plugin page» перенесена сюда из подсказки поля token-а, чтобы в форме не было двух одинаковых
  кнопок; подсказка token-а по-прежнему говорит, что страница plugin-а объясняет, где взять token. Окно token-а при
  следующем входе (`dialogs.tsx`) не тронуто.
- Строки проверенного каталога worfy не изменились: `pluginAddress` (`src/renderer/integrations/model.ts`) даёт `null`
  для источника `worfy`.
- Страница `docs/features/integrations.md` (и перевод `docs/features/ru/integrations.md`, строка commit-а `same-pr`
  осталась верной) говорит, где виден адрес: в строке и в форме.

