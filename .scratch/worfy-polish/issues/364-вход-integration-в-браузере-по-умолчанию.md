# 364 — Вход в Integration открывается в браузере человека, окно worfy — запасной путь

Type: task
Status: done 2026-12-24T04:45Z
PR: #3371
Branch: worfy-polish/364
Blocked by: 355, 356, 363
Source: сообщение владельца со снимком экрана, 2026-12-24; меняет решение Q4 (а) в spec-е worfy-integrations

Кто: агент. Глубина review — `medium`.

## Что происходит

Sign in открывает окно worfy. Google просит в нём passkey и висит на «Verifying it's you…»: ничего не происходит, пока человек не нажмёт «Try
another way». В браузере по умолчанию у человека уже есть входы, пароли и passkey. Main умеет вход через браузер (`via: 'browser'`, loopback
listener в `src/main/integrations/auth/oauth.ts`), но на экране такого выбора нет: обещанная spec-ом ссылка «Open in system browser» не сделана.

Окно worfy выбрали ради второго аккаунта того же сервиса: у каждой Integration свои cookie, вход первого не подхватывается.

## Что делаем

- Sign in и Re-sign in открывают браузер по умолчанию на Machine Project-а.
- Пока вход идёт, строка говорит «Finish signing in in your browser» и даёт «Open again», «Use a worfy window» и «Cancel». Cancel и новый выбор
  сразу закрывают listener; поздний ответ закрытого входа не принимается.
- «Sign in in a worfy window» есть и в «…», с пояснением: для второго аккаунта того же сервиса.
- Страница, на которую браузер возвращается, говорит, что вход закончен и можно вернуться в worfy; при отказе — причину без данных сервиса.
  После входа worfy выходит на передний план.
- Сервис, который не принимает адрес loopback, даёт понятную причину и кнопку «Use a worfy window».
- На Linked machine строка называет Machine, где открылся браузер.
- Решение записано по правилам проекта: ADR или дополнение к нему, если Q4 там есть, и `docs/features/integrations.md`.

## Готово, когда

- [x] Test: Sign in и Re-sign in вызывают `via: 'browser'`; «Use a worfy window» во время входа закрывает listener и открывает окно; Cancel закрывает всё.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-browser-sign-in.test.ts test/unit/integrations-oauth-redirect.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx test/unit/add-integration-dialog.test.tsx test/contract/integrations-over-link.test.tsx test/contract/integrations-oauth.test.ts test/unit/settings-health.test.tsx --repeats 9` exit 0 · mac - · af025130fc8fa89480c59575b27084b974d4ef15
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-browser-sign-in.test.ts test/contract/integrations-over-link.test.tsx test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx --repeats 9` exit 0 · mac - · 3e48108b53246b44c79e45b4b8d9786cc985af6c
- [x] Test: ответ с чужим `state`, ответ после Cancel и второй ответ не меняют вход.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-browser-sign-in.test.ts test/unit/integrations-oauth-redirect.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx test/unit/add-integration-dialog.test.tsx test/contract/integrations-over-link.test.tsx test/contract/integrations-oauth.test.ts test/unit/settings-health.test.tsx --repeats 9` exit 0 · mac - · af025130fc8fa89480c59575b27084b974d4ef15
- [x] Test: отказ сервиса и адрес, который он не принял: строка возвращается к прежнему статусу с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-browser-sign-in.test.ts test/unit/integrations-oauth-redirect.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx test/unit/add-integration-dialog.test.tsx test/contract/integrations-over-link.test.tsx test/contract/integrations-oauth.test.ts test/unit/settings-health.test.tsx --repeats 9` exit 0 · mac - · af025130fc8fa89480c59575b27084b974d4ef15
- [x] Test: Linked machine: строка называет Machine.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-browser-sign-in.test.ts test/unit/integrations-oauth-redirect.test.ts test/unit/integrations-section.test.tsx test/unit/settings-integrations.test.tsx test/unit/add-integration-dialog.test.tsx test/contract/integrations-over-link.test.tsx test/contract/integrations-oauth.test.ts test/unit/settings-health.test.tsx --repeats 9` exit 0 · mac - · af025130fc8fa89480c59575b27084b974d4ef15
- [x] e2e входа на заглушке сервиса проходит через браузер-заглушку и через окно.
  - evidence: review pass · PR #3364 · - - · 20658757d87bf1f9458a2f7ed81ac7bd934f5ffb
- [x] Mutant-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <test files of the mutated modules>` exit 0, exit 1 on each of 31 mutants of review round 1 (41 more in the first round, with worfy-polish/376) · mac - · af025130fc8fa89480c59575b27084b974d4ef15
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <test files of the mutated modules>` exit 0, exit 1 on each of 24 mutants of review round 2 (with worfy-polish/376) · mac - · 3e48108b53246b44c79e45b4b8d9786cc985af6c
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3364 · - - · 20658757d87bf1f9458a2f7ed81ac7bd934f5ffb
- [ ] (вручную) Вход в Jira через браузер по умолчанию с аккаунтом Google и passkey.

## Где в коде

- `src/renderer/integrations/IntegrationsSection.tsx`, `src/main/integrations/auth/oauth.ts`, `src/main/ipc/integrations.ts`, `src/shared/ipc/integrations.ts`

## Итог

**Браузер по умолчанию.** Sign in и Re-sign in в разделе Project-а, в Settings → Integrations, в Add integration, в chip-е «MCP n/m» и на экране
первого запуска открывают браузер по умолчанию на Machine Project-а. Строка говорит «Finish signing in in your browser» (на Linked machine — с её
именем) и даёт «Open again», «Use a worfy window» и «Cancel». «Sign in in a worfy window» есть и в «…».

**Один вход на Integration** (`src/main/integrations/auth/oauth.ts`). Тот же путь присоединяется к идущему входу. Другой путь, Cancel и Sign out
завершают его и сразу закрывают listener; поздний, второй и чужой ответ ничего не меняет. Listener стоит на `127.0.0.1`, проверяет `state`, PKCE
делает SDK. Страница возврата говорит словами worfy, без кода, token-а и текста сервиса. Открывается только `https://` (`http://` — на этом компьютере).

**Адрес с портом.** worfy регистрирует у сервиса адрес listener-а вместе с портом и потом слушает тот же порт: сравнивают ли порт Atlassian и
Linear, не проверено. Если порт занят или client зарегистрировало окно worfy, регистрируется ещё один client. Отказ в адресе при регистрации назван
с кнопкой «Use a worfy window». Ошибку на самой странице сервиса worfy не видит, поэтому об окне worfy говорит подсказка в строке.

**Решение** записано в Amendment к ADR-0111: оно меняет ответ Q4 (а) spec-а `worfy-integrations`.

**После review (раунд 1).** Вход, который другой экран начал заново другим путём, chip и Health не показывают отказом, а следят за новым;
причина прежнего отказа уходит, когда Integration подключена. Срок 10 минут один на весь вход. Код, verifier и `state` не попадают в текст
ошибки и в журнал. Refresh, на который сервис ответил после нового входа или Sign out, ничего не пишет. Вход, начатый во время Sign out,
ждёт его конца. Кнопки действий в chip-е — `Button` из `src/renderer/theme`. Focus остаётся в строке, когда её кнопка исчезла.

**После review (раунд 2).** Причина отказа «Turn off for this Session» остаётся в строке chip-а: с подключением уходит только причина входа.
Popover chip-а сдвигается, когда причина делает его шире. Вход, начатый во время Sign out, говорит «Signing out first…» с одной кнопкой Cancel
(в том окне, где нажали Sign out), и срок 10 минут считает и это ожидание.

Mutant-ы: 41 первой версии, 31 раунда 1 и 24 раунда 2 на этот ticket и 376 вместе, все красные. e2e через браузер-заглушку и через окно написан, запускает его CI. gate fast и приложение
локально не запускались, Windows не проверялась, настоящего входа в сервис не было. Снимки сделаны на вымышленных данных.
