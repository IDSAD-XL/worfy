# 331 — Integrations: список после закрытия Add integration, статус отказа в Settings

Type: task
Status: claimed 2026-12-23T05:51Z
Branch: worfy-polish/329
Blocked by: 330
Source: чтение Integrations на main `ffebe36ba` агентом Orchestrator-а, 2026-12-23; два test-а, которые это показывают, красные

Кто: агент. Глубина review — `low`.

## Что происходит

1. Integration добавлен, «Signed in», человек нажал Esc или щёлкнул мимо окна вместо Done: список прежний, «No Integrations in … yet».
   Повторное добавление с той же меткой отклонено. Причина: `onClose` окна только закрывает его, `reload()` есть лишь в `onDone`
   (`src/renderer/integrations/IntegrationsSection.tsx`). По коду так же ведёт себя Cancel во время входа OAuth.
2. Settings → Integrations пишет «Signed in», когда proxy уже знает, что token отклонён: `integrationsMachine`
   (`src/main/ipc/integrations.ts`) proxy не спрашивает.

## Что делаем

- Закрытие окна любым путём перечитывает список; Cancel во время входа — ещё раз, когда вход окончился.
- Settings берёт статус по тому же правилу, что и панель Project-а.

## Готово, когда

- [ ] Test-ы на Esc, щелчок мимо окна и Cancel во время входа; красный до правки хотя бы первый.
- [ ] Test: отказ token-а, известный proxy, виден в Settings.
- [ ] `docs/features/integrations.md` обновлена, где она это описывает. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/integrations/IntegrationsSection.tsx`
- `src/main/ipc/integrations.ts`
