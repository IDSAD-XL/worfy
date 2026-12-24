# 356 — Integrations: статус входа говорит правду после закрытого окна входа и после перезапуска

Type: task
Status: done 2026-12-24T01:06Z
PR: #3356
Branch: worfy-polish/356
Blocked by: None — can start immediately
Source: чтение `src/renderer/integrations/` и `src/main/ipc/integrations.ts` на main `1c6ffd717`, 2026-12-24; два красных test-а

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Сервис отозвал вход OAuth, строка Integration говорит «Sign-in needed». Человек жмёт Sign in и закрывает окно входа. Строка становится
   «Signed in», кнопка Sign in пропадает. `signIn` в `src/renderer/integrations/IntegrationsSection.tsx:270` после неудачи удаляет ответ сервиса,
   и `statusOf` берёт статус, прочитанный при открытии раздела.
2. Человек ввёл token, пока сервис отвечал 503 или 429 либо не было сети. Позже token сработал, строка «Signed in». После перезапуска worfy
   там «Sign-in needed», хотя Session-ы этим token-ом работают; Test выключен, остаётся вводить token заново. `statusOf`
   (`src/main/ipc/integrations.ts:316`) требует `signIn`, а его пишет только проверка при вводе token-а.

## Что делаем

- После неудачного или закрытого входа строка возвращается к тому, что показывала до нажатия.
- Удачный ответ сервиса на `integrations.tools` с сохранённым token-ом записывает, что вход проверен, если записи нет.
- Для token-а, который ещё ни разу не проверен, Test в меню доступен. Token, на который сервис ответил 401, остаётся «Sign-in needed».

## Готово, когда

- [x] Test: закрытое окно входа и неудачный вход после «Sign-in needed» от сервиса: строка «Sign-in needed», кнопка Sign in есть.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/integrations-section.test.tsx` exit 0 · mac - · b2fb776f1402bfb72fedb39cabb45a2863a689c8
- [x] Test: token введён при ответе 503, позже tools прочитаны: после перезапуска «Signed in» в Project settings и в Settings.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-screen.test.ts` exit 0 · mac - · b2fb776f1402bfb72fedb39cabb45a2863a689c8
- [x] Test: token введён при ответе 503, перезапуск до первой удачной проверки: Test доступен и его удача даёт «Signed in»; ответ 401 — «Sign-in needed».
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/integrations-screen.test.ts test/unit/integrations-section.test.tsx` exit 0 · mac - · b2fb776f1402bfb72fedb39cabb45a2863a689c8
- [x] Mutant-ы красные.
  - evidence: commit pass · Integrations: the sign-in status is true after a closed sign-in window and after a restart · - - · 7c9a9ceda27b98a34889040c9d8002494dd8919e
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3352 · - - · d9960f25aaf19c349e4cd7a2e54e63dd65c1eb1f

## Где в коде

- `src/renderer/integrations/IntegrationsSection.tsx`, `src/main/ipc/integrations.ts`

## Итог

**Закрытый или неудачный вход.** Строка запоминает ответ сервиса до нажатия Sign in (или Re-sign in) и возвращает его, с tools и ценой. Если
за время входа пришёл новый ответ сервиса или человек нажал Sign out, остаётся это новое.

**Token, введённый, пока сервис не отвечал.** Когда `integrations.tools` удался и token за это время не сменился, main записывает вход так же,
как проверка token-а (у Basic с e-mail), и забывает прежнюю ошибку. Не удалось записать — ответ сервиса на экране тот же, следующий
удачный список пробует снова. Записывает только `integrations.tools`: одна работа Session вход не записывает. Вызов с Linked machine
получает ответ и ничего не записывает (ADR-0066, пункт 3).

**Test до первой проверки.** После перезапуска строка «Sign-in needed», но Test доступен, пока token сохранён (поле `kept`); сам раздел сервис
об этом token-е не спрашивает. Test доступен и сразу после Cancel в окне token-а, если сервис не ответил. Main после перезапуска не
отличает непроверенный token от того, на который сервис ответил 401: Test доступен для обоих, и на 401 строка остаётся «Sign-in needed».

**Что изменилось из прежнего.** Test «asks the service nothing for a token kept but never checked» держал обратное правило и заменён:
`integrations.tools` теперь спрашивает сервис о сохранённом token-е. Без token-а и для stdio без переменной по-прежнему ничего не запускается.

**Граница.** Если token аккаунта `gh` впервые сработал уже после ввода, имя аккаунта в строке не появляется: при записи оно неизвестно.

Test-ы: `test/contract/integrations-screen.test.ts`, `test/unit/integrations-section.test.tsx`. 14 mutant-ов, все красные. gate fast не
запускался: полный run делает CI. Windows не проверялась. `src/main/integrations/` не изменён.

**После review (раунд 1).** Неудачный вход может стоить сохранённых token-ов (сервис отказал в коде), поэтому после неудачи раздел читает статус
заново: main говорит «Sign-in needed» — строка показывает это. `integrations.tools` отвечает и полем `kept`, так что Test остаётся доступен после
401, пришедшего при открытом разделе. Ответ сервиса о непроверенном token-е main запоминает как его последнюю проверку, и ошибка 503 одинакова в
Project settings и в Settings. Ещё 6 mutant-ов, все красные.
