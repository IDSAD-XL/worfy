# 184 — Окно входа Integration: `destroy()` показанного окна может уронить main на macOS

Type: bug
Status: done 2026-12-02T23:53Z
PR: #2543
Branch: worfy-polish/184
Blocked by: None — can start immediately
Source: review PR #2405 (worfy-dev-speed 09, round 1, 2026-11-29) и [worfy-polish 112](112-quiet-windows-позднее-окно-зависает-на-macos.md),
раздел «Что известно».

Кто: агент. Глубина review — `medium`.

## Что происходит

- На macOS `destroy()` показанного окна иногда шлёт событие `hide` уже уничтоженному окну. Electron сам вешает на
  `show`/`hide`/`minimize`/`maximize`/`restore` окна свой listener `visibilityChanged`. Он зовёт `this.isVisible()` и
  бросает `TypeError: Object has been destroyed` (polish 112). На uncaught exception main Electron показывает модальное
  окно «A JavaScript error occurred in the main process», и оно держит поток main, пока его не закроют
  (`src/main/diagnostics/uncaught-stderr.ts:1-10`).
- В CI это видно: e2e test-ы recordClip в `test/e2e/evidence-capture.spec.ts` уничтожали показанное окно, и main
  выходил с кодом 70 из-за этой строки. Пример — CI job 140580017426, 2026-11-27. С worfy-dev-speed 09 (PR #2405) e2e
  снимает этот listener перед `destroy()` и сам больше не падает. Поэтому путь приложения этот test больше не ловит.
- Код worfy уничтожает показанное окно в одном месте: окно входа Integration. Оно создаётся с `show: true`
  (`src/main/integrations/auth/oauth.ts:141`), а `close()` уничтожает его показанным (`:173`). Этот `close()` зовут
  `finally` каждого входа (`:615`) и отмена входа (`:441`). Значит, у пользователя на macOS вход в Integration может
  кончиться модальной ошибкой main.

## Что строить

1. В `close()` окна входа (`src/main/integrations/auth/oauth.ts:170-175`) окно сначала прячется, а уничтожается после
   события `hide`. Другой путь — снять listener `visibilityChanged` Electron, как это делает `destroyFirstWindow` в
   `test/e2e/evidence-capture.spec.ts`. Выбор пути и его причина — в «Итог».
2. Окно, которое пользователь закрыл сам (событие `closed`), остаётся как есть: его уничтожает Electron.

## Где в коде

- `src/main/integrations/auth/oauth.ts` — окно входа и его `close()`.
- `test/e2e/integrations.spec.ts` — e2e Integration-ов; сюда — test закрытия окна входа.
- `test/contract/` — contract test `close()`, если путь проверяется без Electron.

## Готово, когда

- [ ] Сначала красный test: e2e открывает окно входа Integration и заканчивает вход отменой и успехом. Он ловит
  uncaught exception main (проверка `uncaughtExit` в `test/e2e/helpers.ts`). Если e2e не может показать гонку
  детерминированно, contract test проверяет, что `close()` не зовёт `destroy()` у видимого окна до `hide`. Test
  красный до правки — в «Итог».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-oauth-redirect.test.ts test/contract/integrations-oauth.test.ts` exit 0; exit 1 without the fix · mac - · e25816f044368e08c1a4b9e07ee9ae7d36145dae
  - evidence: review pass · PR #2543 · - - · 286936a707276688dc95773e8d6341ebc82f34aa
- [ ] `close()` окна входа больше не уничтожает показанное окно напрямую. Test зелёный; e2e зелёный на CI в каждом
  shard-е macOS, где он идёт.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-oauth-redirect.test.ts test/contract/integrations-oauth.test.ts` exit 0; the e2e is not run here · mac - · e25816f044368e08c1a4b9e07ee9ae7d36145dae
  - evidence: review pass · PR #2543 · - - · 286936a707276688dc95773e8d6341ebc82f34aa
- [ ] Отмена входа и конец входа по-прежнему закрывают окно и ничего не оставляют: test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-oauth-redirect.test.ts test/contract/integrations-oauth.test.ts` exit 0 · mac - · e25816f044368e08c1a4b9e07ee9ae7d36145dae
  - evidence: review pass · PR #2543 · - - · 286936a707276688dc95773e8d6341ebc82f34aa
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · e25816f044368e08c1a4b9e07ee9ae7d36145dae
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/46984054349/job/143839662873 · ci - · 286936a707276688dc95773e8d6341ebc82f34aa

## Итог

**Выбран путь: снять listener-ы Electron, затем `destroy()`.** В `close()` окна входа
(`src/main/integrations/auth/oauth.ts`) у окна снимаются все listener-ы пяти событий, на которых Electron держит
`visibilityChanged`: `show`, `hide`, `minimize`, `maximize`, `restore`. Потом окно уничтожается. Позднее `hide` приходит
окну без listener-ов, и main продолжает работу. Окно, которое человек закрыл сам, не трогается: `isDestroyed()` уже true.

**Почему не «спрятать и ждать `hide`».** На macOS Electron 44 шлёт `hide` не из `hide()`, а из
`windowDidChangeOcclusionState` (`shell/browser/ui/cocoa/electron_ns_window_delegate.mm`, ветка `44-x-y`): когда окно
перестало быть видно. У окна, которое уже целиком закрыто другим, видимость от `hide()` не меняется, события может не
быть, и окно осталось бы в памяти навсегда. Запасной timer вернул бы ту же гонку. Это вывод из исходников Electron, в
живом приложении он не проверялся.

**Выборы, о которых Ticket молчит.**
- Listener-ы снимаются по событию, а не по имени `visibilityChanged`, как в e2e. Имя внутреннее, а других listener-ов
  этих событий у окна входа нет: в `src/main` их никто не вешает.
- Код один для всех ОС: после `destroy()` эти события не нужны нигде.
- Окно уничтожается показанным. Условие пункта 2 «не напрямую» прочитано как «не раньше, чем снят listener»: это второй
  путь из «Что строить». Условие пункта 1 «не зовёт `destroy()` до `hide`» относится к первому пути, поэтому contract test
  проверяет другое: позднее событие уничтоженного окна ничего не бросает.
- Отмены из приложения у входа нет (её кнопки нет), поэтому test-ы проверяют три конца: `close()` до redirect-а, отказ
  сервиса и успех, а закрытие человеком — отдельно.

**Test-ы.** Красные до правки (M0, 25 из 47 в двух файлах): `test/unit/integrations-oauth-redirect.test.ts` —
«closed by worfy is destroyed once, and a late `…` of the destroyed window throws nothing» для пяти событий, «cancelled
before any redirect…», «opens the page…»; `test/contract/integrations-oauth.test.ts` — «a sign-in that succeeded and one
the service refused…» и все test-ы, где вход идёт через окно. Stand-in окна в обоих файлах теперь держит listener, как
Electron, и кончает `destroy()` поздним `hide`.

E2e в `test/e2e/integrations.spec.ts`: отказ, успех, закрытие человеком. Гонка в нём детерминирована: после каждого
`destroy()` test сам шлёт окну все пять событий, и uncaught exception main поймал бы `uncaughtExit`. Локально не
запускался (запрет брифа), в том числе не проверено, что без правки он красный.

| Мутант `close()` | Красных test-ов |
| --- | --- |
| M0 без снятия listener-ов | 25 |
| M1 `hide` не снят | 25 |
| M2 снятие после `destroy()` | 25 |
| M3 снятие при открытии окна | 6 |
| M4 без проверки `isDestroyed()` | 6 |
| M5 без `destroy()` | 8 |
| M6 `restore` не снят | 1 |
| M7 снятие и у окна, закрытого человеком | 1 |

**Проверено.** 25 файлов unit и contract test-ов Integration-ов и соседних модулей — 506 из 506, exit 0. `pnpm lint`,
`pnpm typecheck` — exit 0. Не проверено: e2e, `pnpm test` целиком и gate fast (запрет брифа) — их ждёт `ci-ok`.
