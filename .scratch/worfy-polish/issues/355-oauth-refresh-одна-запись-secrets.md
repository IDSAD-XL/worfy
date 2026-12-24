# 355 — Обновлённые token-ы OAuth пишутся одной записью: отказ диска не стирает вход

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/355
Blocked by: None — can start immediately
Source: чтение `src/main/integrations/` на main `1c6ffd717`, 2026-12-24; красный test

Кто: агент. Глубина review — `medium`.

## Что происходит

Access token Integration истёк, worfy обновил его. `saveTokens` (`src/main/integrations/auth/oauth.ts:352`) через `keepOnly` (`:278`) делает
несколько записей `secrets.json` подряд: удаляет все секреты Integration, возвращает client, пишет access, потом refresh. Если одну из записей
посередине система отклонила (файл держит antivirus или indexer, диск полон), вход потерян: старый refresh token сервис уже погасил, новый
не записан. Каждый tool отвечает «Sign-in needed».

## Что делаем

- Набор секретов одной Integration заменяется одной записью файла: либо новый набор целиком, либо прежний.
- Этим путём идут `saveTokens` и `invalidateCredentials`.
- Запись новых token-ов отклонена: текущий вызов и следующие в этом запуске worfy работают с новыми token-ами из памяти, запись повторяется
  при следующем обращении к ним. Sign out, Remove и новый вход стирают и копию в памяти. Token-ы не попадают ни в log, ни в текст ошибки.

## Готово, когда

- [x] Test: отказ любой записи во время refresh-а: вызов отвечает, следующий вызов отвечает, после удачной записи новый экземпляр store видит новые token-ы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts --repeats 9` exit 0 · mac - · 56013b62761ecba19f7c86fdbbc6482b7117bc7e
- [x] Test: замена набора — одна запись файла; отказ оставляет в файле прежний набор целиком; секреты других Integrations не меняются.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-store.test.ts test/unit/link-secrets-write.test.ts --repeats 9` exit 0 · mac - · 56013b62761ecba19f7c86fdbbc6482b7117bc7e
- [x] Test: Sign out, Remove и новый вход после отклонённой записи не оставляют старых token-ов в памяти.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-oauth.test.ts --repeats 9` exit 0 · mac - · 56013b62761ecba19f7c86fdbbc6482b7117bc7e
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-store.test.ts --repeats 9` exit 0 · mac - · 56013b62761ecba19f7c86fdbbc6482b7117bc7e
- [x] Mutant-ы красные.
  - evidence: commit pass · worfy-polish/355: write a refreshed OAuth sign-in in one write · - - · 95039abea92895882eb34e0b88f77282050907de
  - evidence: commit pass · worfy-polish/355: a new sign-in is kept whole or not at all, and a held write is tried once a second · - - · 56013b62761ecba19f7c86fdbbc6482b7117bc7e
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3351 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/main/integrations/auth/oauth.ts`, `src/main/integrations/store.ts`, хранилище секретов под ним

## Итог

**Одна запись.** `SecretStore` получил `update(changes)`: несколько ключей ставятся и удаляются одной записью файла, `set` и `delete` идут
через него же. На нём стоит `IntegrationStore.replaceSecrets(id, secrets)` — замена всего набора одной Integration; при отказе она бросает
ошибку и ничего не меняет ни в файле, ни в памяти. Sign out и Remove тоже удаляют все ключи одной записью.

**Refresh и отзыв.** Refresh и `invalidateCredentials` идут через `replaceOrHoldSecrets`: отклонённый набор остаётся в памяти
`IntegrationStore`. Через секунду его один раз дописывает timer; если диск отказал и тогда, дописывает чтение секрета, не чаще раза в
секунду, а между попытками отвечает память. Timer снимают Sign out, Remove, новый вход и удачная запись. Копия лежит в store, а
не в OAuth, поэтому её видят и proxy, и вырезание token-ов из ответов сервиса. В log идёт одна строка на отклонённый набор: файл и код
ошибки, без значений.

**Новый вход: всё или ничего.** Отказ записи кончает вход ошибкой, которую видит человек. Вход до него остаётся как был: в файле, а если он
сам ждал записи после refresh-а, то в памяти. Время входа в `integrations.json` пишется до token-ов и при отказе возвращается. Client,
зарегистрированный поверх прежнего входа, записывается только вместе с новыми token-ами: прежние token-ы выданы прежнему client-у. Если
сервис отверг code нового входа (`invalid_grant`), token-ы прежнего тоже остаются.

**Что стирает память.** `deleteSecrets` и `remove` стирают её до записи: если диск отказал и им, Sign out кончается ошибкой, в памяти token-ов
уже нет, а в файле остаётся прежний набор. Удачный новый вход ставит свой набор на место старого.

**Границы.** Если worfy закрыть раньше, чем запись после refresh-а удалась (хотя бы в первую секунду), в файле останется вход до refresh-а, и сервис попросит войти
снова. Окно входа закрыли без redirect-а, а диск не дал удалить client: он остаётся до следующего такого конца.

Test-ы: `test/contract/integrations-oauth.test.ts`, `test/contract/integrations-store.test.ts`, `test/unit/link-secrets-write.test.ts`.
14 mutant-ов первого круга, 11 второго и 7 третьего, все красные. gate fast не запускался: полный run делает CI. Windows не проверялась, отказ записи
сыгран подменой `renameSync`.
