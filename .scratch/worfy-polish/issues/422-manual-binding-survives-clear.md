# 422 — Ручная привязка Session к Ticket переживает /clear

Type: task
Status: done 2026-12-25T02:30Z
PR: #3431
Branch: worfy-polish/422
Blocked by: None — can start immediately
Source: scan 2026-12-25 (запуск Autopilot из чата, картинки, Bindings), дефект 2; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

Человек перетащил Session Node на Ticket и набрал `/clear`. Node тот же, а id беседы новый: `node-sessions.ts` (`apply`, `init`) пишет его в Node, но `bindings.json` хранит Binding под старым id. Линия к Ticket-у пропадает, rail говорит «Not bound», Session уходит из списка «To» в Changes, «Fix checks» открывает новую Session. Человеку об этом не сказано.

Red test: `scans/chatstart/zz-scan-binding-clear.test.ts` в папке Orchestrator-а (вне репозитория).

## Решение (Orchestrator, 2026-12-25; владелец может изменить)

- Ручной Binding переносится: человек привязал Node, а Node остался.
- Binding от запуска («Ship ticket», «Run wave», `source: 'launch'`) не переносится: он говорит, для чего была начата прежняя беседа. Новая привяжется сама по своим действиям (claim, branch). Перенос оставил бы Session, занятую другим делом, на закрытом Ticket-е, и правило архива «Ticket done» убрало бы её с Canvas. Red test scan-а ждёт переноса обоих: исправь его под это решение.

## Что делаем

- При смене id беседы у того же Node ручной Binding копируется под новый id. Запись под старым остаётся: по ней история называет Ticket прежней беседы.
- Resume и переименование id без новой беседы: сверь, что Binding уже переносится или не теряется; если теряется, перенеси оба вида.
- «Remove binding» после `/clear` убирает Binding новой беседы и не возвращает его при следующем `/clear`.
- Binding Subagent-а (`agentId`) не копируется: Subagent остался в прежней беседе.
- Codex: смена thread-а у того же Node даёт то же правило.
- Запись не удалась — Session работает дальше, отказ виден в log-е без содержимого.

## Готово, когда

- [x] Test-ы, красные без исправления: `/clear` с ручным Binding, с launch, с обоими, дважды подряд, после Remove binding, перезапуск worfy после `/clear`, Codex.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the new tests of the 4 changed test files exit 0; without the carry 7 of them red, exit 1; the launch-only case is held by a mutant · mac - · 9b3a2d98fcaa28f60e398859356762d7dcc9a5d7
- [x] Прежние test-ы Bindings, архива и Session Node зелёные, mutant-ы красные. `docs/features` о привязке говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 78 test files of the touched modules exit 0; 7 mutants red; `pnpm lint` exit 0, the page read against the code · mac - · 9b3a2d98fcaa28f60e398859356762d7dcc9a5d7
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3422 · - - · 6ce7e47341a97bb638f1247312e54ac61168c605

## Где в коде

- `src/main/agent/node-sessions.ts` — `apply`
- `src/main/layout/bindings.ts`
- `src/shared/binding/resolve.ts`

## Итог

- **Подтверждено red test-ом scan-а** на базе: после `/clear` Node не привязан, и ручной Binding, и launch. По решению выше переносится только ручной, ожидание для launch в test-е исправлено.
- **Перенос.** Когда Session сообщает новый id беседы, `NodeSessions.apply` (`src/main/agent/node-sessions.ts`) до записи id в Node зовёт `BindingStore.carryManual` (`src/main/layout/bindings.ts`). Ручной Binding копируется под новый id, запись под старым остаётся. Launch и Binding-и Subagent-ов не копируются. Окна узнают о копии обычным `bindings.changed`.
- **«Remove binding» и повторный `/clear`.** Копия берётся с беседы, которая была на Node прямо перед этим: снятый Binding не возвращается, перепривязанный переносится новым.
- **Resume и переименование без новой беседы** ничего не теряли: Binding записан под id Claude Code, а не под временным id Session, и resume этот id не меняет. Оба вида остаются, test это держит. `/clear` первым сообщением после перезапуска worfy переносит ручной.
- **Codex.** Правило то же, оно не смотрит на Vendor. Своей команды `/clear` у Codex в worfy нет; thread сменится, только если resume ответит другим id, так test и сделан.
- **Отказ записи** не мешает Session: предупреждение в log-е называет Node и ошибку записи, но не Ticket и не Epic.

Что стоит знать:

- Test «launch не переносится» зелёный и без исправления: раньше не переносилось ничего. Его держит mutant «launch переносится тоже».
- Кроме файлов из «Где в коде» изменён `src/main/agent/app-node-sessions.ts`: одна строка даёт Node Session-ам store Binding-ов. `src/shared/binding/resolve.ts` менять не пришлось.

Вопрос владельцу: Orchestrator тоже можно привязать вручную, и после `/clear` в нём Binding теряется так же (`src/main/agent/orchestrator.ts`, `apply`; прочитано в коде, не запускалось). Рекомендация: то же правило отдельным ticket-ом, но не для «New Orchestrator Session»: там человек сам начинает заново.

Проверено: 78 test-файлов затронутых модулей, новые test-ы с `--repeats 9`, `pnpm typecheck`, `pnpm lint` — exit 0; 7 mutant-ов, все красные. gate fast не запускался: полный run делает CI.

Не проверено: настоящие Claude Code и Codex, e2e, Windows, окно приложения (линия, rail, «To»).
