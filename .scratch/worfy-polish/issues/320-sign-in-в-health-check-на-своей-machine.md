# 320 — «Sign in…» в Health check входит в gh на той Machine, которую проверила строка

Type: task
Status: claimed 2026-12-23T01:58Z
Branch: worfy-polish/320
Blocked by: —
Source: чтение Linked machines на main `f936f05b8` агентом Orchestrator-а, 2026-12-23; записано раньше в worfy-feature-docs/16 как невоспроизведённое, теперь test красный

Кто: агент. Глубина review — `low`.

## Что происходит

Окно показывает Linked machine, человек открывает Health check. Строка «GitHub accounts» проверяет `gh` этой Machine
(`firstRun.*` — `local`), а «Sign in…» открывает Terminal с `gh auth login` на другой: `terminal.open` и `layout.apply`
идут на Machine окна.

## Что делаем

Вход открывается на той же Machine, что проверялась. Если Terminal-у этой Machine в таком окне негде появиться, кнопка
говорит, что нужно открыть свой Project, и ничего не запускает на другой. То же проверить у «Sign in…» строк Vendor-ов.

## Готово, когда

- [ ] Test: окно на Linked machine, «Sign in…»; на другой Machine не открыт ни один Terminal. Красный до правки.
- [ ] Окно на своей Machine — как сейчас.
- [ ] `docs/features/onboarding.md` говорит, что происходит в окне на Linked machine.
- [ ] CI PR-а зелёный.

## Где в коде

- Health check в `src/renderer/` (найти по «Sign in…»), `src/main/first-run/`
