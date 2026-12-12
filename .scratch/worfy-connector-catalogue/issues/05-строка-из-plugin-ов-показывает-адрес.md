# 05: Строка из plugin-ов показывает адрес сервера (атрибуция, spec п. 4)

Type: bug
Status: claimed 2026-12-12T18:18Z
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
- [ ] Страница функции говорит, где виден адрес.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Итог

