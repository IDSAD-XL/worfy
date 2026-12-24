# 364 — Вход в Integration открывается в браузере человека, окно worfy — запасной путь

Type: task
Status: claimed 2026-12-24T01:57Z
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

- [ ] Test: Sign in и Re-sign in вызывают `via: 'browser'`; «Use a worfy window» во время входа закрывает listener и открывает окно; Cancel закрывает всё.
- [ ] Test: ответ с чужим `state`, ответ после Cancel и второй ответ не меняют вход.
- [ ] Test: отказ сервиса и адрес, который он не принял: строка возвращается к прежнему статусу с причиной.
- [ ] Test: Linked machine: строка называет Machine.
- [ ] e2e входа на заглушке сервиса проходит через браузер-заглушку и через окно.
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.
- [ ] (вручную) Вход в Jira через браузер по умолчанию с аккаунтом Google и passkey.

## Где в коде

- `src/renderer/integrations/IntegrationsSection.tsx`, `src/main/integrations/auth/oauth.ts`, `src/main/ipc/integrations.ts`, `src/shared/ipc/integrations.ts`
