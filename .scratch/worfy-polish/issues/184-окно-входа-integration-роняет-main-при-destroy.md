# 184 — Окно входа Integration: `destroy()` показанного окна может уронить main на macOS

Type: bug
Status: claimed 2026-12-02T22:14Z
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
- [ ] `close()` окна входа больше не уничтожает показанное окно напрямую. Test зелёный; e2e зелёный на CI в каждом
  shard-е macOS, где он идёт.
- [ ] Отмена входа и конец входа по-прежнему закрывают окно и ничего не оставляют: test.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
