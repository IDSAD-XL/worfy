# 356 — Integrations: статус входа говорит правду после закрытого окна входа и после перезапуска

Type: task
Status: claimed 2026-12-23T23:54Z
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

- [ ] Test: закрытое окно входа и неудачный вход после «Sign-in needed» от сервиса: строка «Sign-in needed», кнопка Sign in есть.
- [ ] Test: token введён при ответе 503, позже tools прочитаны: после перезапуска «Signed in» в Project settings и в Settings.
- [ ] Test: token введён при ответе 503, перезапуск до первой удачной проверки: Test доступен и его удача даёт «Signed in»; ответ 401 — «Sign-in needed».
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/integrations/IntegrationsSection.tsx`, `src/main/ipc/integrations.ts`
