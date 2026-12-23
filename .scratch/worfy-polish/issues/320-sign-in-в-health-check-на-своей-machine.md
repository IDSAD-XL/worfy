# 320 — «Sign in…» в Health check входит в gh на той Machine, которую проверила строка

Type: task
Status: done 2026-12-23T02:35Z
PR: #3309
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-health.test.tsx test/unit/sign-in-terminal.test.tsx test/unit/settings-vendors.test.tsx --repeats 9` exit 0; before the change exit 1, layout.apply and terminal.open reached the Linked machine · mac - · 2c6314bdacf74a3ea75857bf318423fe94d776f2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-integrations.test.tsx --repeats 9` exit 0; before the change exit 1, integrations.signIn, setOnIn and setAccounts reached the Linked machine · mac - · f5eef1937efd7ffa7309acf76449c1d024fcc912
- [ ] Окно на своей Machine — как сейчас.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/settings-health.test.tsx test/unit/first-run-dialog.test.tsx test/unit/settings-vendor-accounts.test.tsx` exit 0, the earlier tests of a window on this Machine unchanged · mac - · 2c6314bdacf74a3ea75857bf318423fe94d776f2
- [ ] `docs/features/onboarding.md` говорит, что происходит в окне на Linked machine.
  - evidence: commit pass · worfy-polish/320: Health check sign-ins never start on the Linked machine a window shows · - - · 2c6314bdacf74a3ea75857bf318423fe94d776f2
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3304 · - - · 0d38a3bc8c7d061bb1c8b41159665a475eb8176b

## Где в коде

- Health check в `src/renderer/` (найти по «Sign in…»), `src/main/first-run/`

## Итог

- **Воспроизведено**: окно на Linked machine, «Sign in…» строки «GitHub accounts» — на другую Machine уходили `layout.apply`,
  `terminal.open` с `gh auth login` и снова `layout.apply`. Test был красный именно на этом.
- «Sign in…» строк «GitHub accounts» и Vendor account в таком окне ничего не спрашивает и ничего не запускает. Tooltip
  кнопки и строка в диалоге говорят: «Open a Project of this Machine first: this sign-in is this Machine's, and its Terminal
  opens on that Project's Canvas.» Команду строки GitHub по-прежнему можно скопировать.
- Та же причина была у Vendor accounts в Health check и в Settings → Vendors («Sign in again», «Open the Terminal» у Add
  account): Terminal Node создавался на Canvas другой Machine. Проверка стоит в общей функции `openAccountSignInTerminal`.
- «Sign in» строки Integration в Health check уходил на Machine окна, хотя строка этой Machine. Ему Canvas не нужен, поэтому
  он теперь открывает окно входа на этой Machine.
- Подсказка Settings → Vendors «Run claude in a Terminal Node» в таком окне уточняет: «of a Project of this Machine».
- Окно на своей Machine ведёт себя как раньше. Вход в Codex открывается в браузере этой Machine, его ошибка не касалась.

- **Settings → Integrations** (добавлено по слову Orchestrator-а): список там этой Machine, а три действия в окне на Linked
  machine уходили на неё — «Sign in», «On in» и «Accounts». Теперь все идут на эту Machine. Чтение списка, «Sign out»,
  «Remove» и «Clean up» и раньше оставались здесь. Раздел Integrations в настройках Project-а не тронут: он следует за
  Machine Project-а.

gate fast не запускался: полный run делает CI. Вход в настоящий `gh` и две
настоящие Machine не проверялись.
