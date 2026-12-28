# 518: Needs you и Allow card: список не пропадает из-за чужого файла, кнопки подписаны, ранний запрос виден

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, область «perm», head `17d054100`

Кто: агент. Глубина review — `medium`. Номера строк — по этому head.

## Что получает человек

Needs you показывает всё, что ждёт ответа, даже если один файл журнала не читается. На второй Machine кнопки Allow и Deny всегда подписаны. Запрос, пришедший до
перезагрузки окна, не теряется за более поздним.

## Что делаем

1. **[med] Журнал Autopilot-а прячет весь Needs you** (`src/main/asks/sources.ts:355`, `src/main/asks/hub.ts:272`, `src/main/autopilot/journal.ts:280`). Ошибка `lastRun` роняет общий
   `Promise.all`. Ошибку журнала ловить отдельно, нечитаемый файл пропускать со строкой в log. Проверить так же остальные источники списка: один отказавший не прячет других.
2. **[med] Первый удачный список после неудачного не приходит в окно** (`src/main/asks/hub.ts:291-294`). Рассылать первый список, если до него `list()` ответил отказом.
3. **[med] Все кнопки Allow card с одной подписью** (`src/main/agent/client-events.ts:67`, рисует `src/renderer/session/PermissionCard.tsx:400`). Когда Masking не может закрыть текст, `Allow`,
   `Always allow` и `Deny` на Linked machine становятся одинаковым «Not shown here…». Подпись — по `kind`: это слова worfy, а не текст человека. Так же у Codex и у карточки Profile-а.
4. **[low] Ранний из двух запросов** (`src/renderer/session/open-requests.ts:72-75`). Окно, где уже есть один запрос, не спрашивает об остальных. Спрашивать один раз при каждом открытии.
5. **[low] Красная ошибка под решённой карточкой** (`src/renderer/session/PermissionCard.tsx:409`). Показывать её, только пока запрос открыт, и без имени канала.
6. **Подозрения, проверить:** отказ `agent.requests` проглочен, и окно пишет «cannot show» без повтора (`src/renderer/session/store.ts:690`, `SessionView.tsx:471`); при том же отказе у Ask в Needs
   you нет ни кнопок, ни причины (`src/renderer/project-panel/NeedsYou.tsx:126`); потерянный ответ назван «did not go through» (`src/renderer/session/question-toast.ts:92`); два вопроса,
   одинаковые после Masking, делят один ключ ответа. Неподтверждённое — в «Итог» с причиной.
7. **[low] Скрытый символ в строке Needs you** (добавлено 2026-12-28; `src/main/asks/sources.ts:156`, `src/shared/asks/asks.ts:368`, `src/main/agent/app-orchestrators.ts:169`). Команда с U+202E
   стоит в строке как есть, а карточка и уведомление пишут `\u202E`. Форма — как в `src/main/notify.ts:423`: `visible(mask(tool))` и `visibleLines(mask(command))`, сначала Masking.

## Готово, когда

- [ ] Test на пункты 1–5 и 7, красный без исправления; каждое подозрение подтверждено test-ом или записано в «Итог» с причиной.
- [ ] `docs/features/` говорит то же, что код; `node scripts/check-feature-docs.mjs` — exit 0.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/asks/`, `src/main/autopilot/journal.ts` (только чтение списка), `src/main/agent/client-events.ts`, `src/renderer/session/`, `src/renderer/project-panel/`
