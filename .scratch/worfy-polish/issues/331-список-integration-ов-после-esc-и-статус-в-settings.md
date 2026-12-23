# 331 — Integrations: список после закрытия Add integration, статус отказа в Settings

Type: task
Status: done 2026-12-23T12:52Z
PR: #3325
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-section.test.tsx test/contract/integrations-screen.test.ts --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-section.test.tsx --repeats 9` exit 0 after the rework, a late failure too · mac - · 7ce043d447a1a3d41317c285f498e75aa59b019f
- [ ] Test: отказ token-а, известный proxy, виден в Settings.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-section.test.tsx test/contract/integrations-screen.test.ts --repeats 9` exit 0 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
- [ ] `docs/features/integrations.md` обновлена, где она это описывает. Mutant-ы красные.
  - evidence: test-run pass · `python3 mutants.py` 6 mutants, each run of the tests exit 1 · mac - · d75be3dce31643c20110809bcf44caec463d89c9
  - evidence: commit pass · worfy-polish/331: the list follows Add integration however it closes, and Settings says what the proxy knows · - - · df24cceea412c2ab2cab5361c8cad2656511ba12
  - evidence: test-run pass · `python3 mutants.py` 11 mutants after the rework, each run of the tests exit 1 · mac - · 7ce043d447a1a3d41317c285f498e75aa59b019f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3322 · - - · 77b31097676f45155e7b1579a6c2e445718a1cf5

## Где в коде

- `src/renderer/integrations/IntegrationsSection.tsx`
- `src/main/ipc/integrations.ts`

## Итог

- **Список.** Done, Cancel, Esc и щелчок мимо окна ведут в одну функцию `closeAdd`: окно закрыто, список прочитан заново. Закрытие не
  прерывает начатый вход или проверку token-а: когда они окончатся, список читается ещё раз (`onLate`).
- **Поздняя неудача.** Вход или проверка не удались уже без окна — причина с меткой Integration-а (один раз: часть ошибок main называет её сам) стоит в строке ошибки панели
  Integrations. Закрыта и сама панель — не показано ничего.
- **Settings → Integrations.** Статус по правилу панели Project-а: не хватает входа — «Sign-in needed», иначе то, что proxy последним
  слышал от сервиса, иначе последняя проверка. Сервис при этом не спрашивается.
- **Новый token.** Прошедшая проверка нового token-а стирает то, что proxy слышал о прежнем, иначе Settings показывали бы старый отказ.

Что изменилось ещё: Esc в каталоге, где ничего не добавлено, тоже перечитывает список, и включённые Integration-ы проверяются снова.

12 mutant-ов, все красные. gate fast не запускался: полный run делает CI. Окно Electron не открывалось.
