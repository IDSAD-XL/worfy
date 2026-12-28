# 523: Linked machine не получает ключ из адреса Integration, а соединение переживает отказ записи

Type: task
Status: open
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, области «link» и «docs3», head `17d054100`

Кто: агент. Глубина review — `high`: ключи и связь двух Machine. Номера строк — по этому head.

## Что получает человек

Вторая машина видит, какие Integrations есть у Project-а, но не их ключи. Смена сети не оставляет Linked machine «online», которая ни на что не отвечает.

## Что делаем

1. **[med] Ключ в адресе или в аргументах уходит на Linked machine с Read only** (`src/main/ipc/integrations.ts:467-482`, `src/renderer/integrations/IntegrationsSection.tsx:91`). Для вызова с Linked machine:
   адрес без query, fragment, имени и пароля; значения `args`, `env` и заголовков спрятаны. Тот же помощник — для всех каналов, которые возвращают запись (`rename`, `setOnIn`, `setAccounts`,
   события). Правка с Linked machine не должна записать спрятанное значение вместо настоящего. Проверить путь ключа в сегменте адреса и в тексте ошибки.
2. **[med] Отказ записи `link/linked.json` во время подключения** (`src/main/link/service.ts:1318`, `src/main/link/server.ts:197`): ошибку `touch` писать в journal и всё равно вызывать `attach`; адрес
   сохранить при следующем случае. Любая другая ошибка в `accept` закрывает WebSocket, а не оставляет его без обработчиков.
3. **[med] «Without the project's skills: …» без Masking** (`src/main/ipc/schedules.ts:107-119`): `skillsMissing` проходит через тот же `text(...)` при любом исходе, в `schedules.history` и в `lastRun`.
4. **Подозрения, проверить:** `src/shared/assistant/linked.ts:78` (название правила без Masking); `src/main/link/remote-calls.ts:251` (поздний ответ возвращает «доступ есть»);
   `src/main/ipc/agent.ts:363-373` (текст отказа Autopilot без Masking).

## Готово, когда

- [ ] Test: ключ в query, в `user:password@`, в аргументе, в `env` и в заголовке не приходит ни в одном ответе и событии Linked machine; своё окно видит запись как прежде.
- [ ] Test: правка с Linked machine сохраняет настоящий ключ.
- [ ] Test: отказ записи при подключении — вызовы получают ответ, необработанной ошибки нет.
- [ ] Test на пункт 3 в `test/contract/linked-answers.test.ts`.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/ipc/integrations.ts`, `src/main/link/`, `src/main/ipc/schedules.ts`, `src/renderer/integrations/`
