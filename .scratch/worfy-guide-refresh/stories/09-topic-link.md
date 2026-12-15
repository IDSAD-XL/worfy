# Code story — worfy-guide-refresh 09: Topic Link: Machines внизу rail, короткий обрыв, Acceptance и Schedules по связи

Kind: pr · Epic: worfy-guide-refresh · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Topic `link` был сверен с `docs/features/link.md` на `9d967195`, а у страницы с тех пор 12 commit-ов. Topic говорил
«Machines section — in the sidebar», хотя Machines теперь стоит внизу rail и несёт точку. Он молчал о коротком обрыве
связи (окно не перезагружается, `link.continue`, epoch), об Acceptance и Schedules в окне Linked machine и о картинках
Results по `results.file`.

- Требование: [Что происходит](../issues/09-topic-link.md#что-происходит)

## 2. Поток данных получает хранимые события и `link.continue`

Code: `src/renderer/guide/topics/link/spec.ts:91-96` · key lines: 92, 95, 96

```ts
    // A short drop: the service keeps its events; RemoteCalls asks to go on and gets the missed ones.
    { from: 'service', to: 'stream', label: 'kept' },
    // The missed events come down into RemoteCalls' top, right of the Edges to the linked handlers,
    // so their label stands clear of the request's.
    { from: 'remote', to: 'stream', label: 'goOn', fromShift: -14, toShift: 10 },
    { from: 'stream', to: 'remote', label: 'missed', fromShift: -10, toSide: 'top', toShift: 70 },
```

- Что делает: на стороне Linked machine над Link service стоит блок Kept events. Три связи: service кладёт туда свои
  события; RemoteCalls этой Machine просит продолжить (`link.continue`); пропущенные события идут обратно в
  RemoteCalls. Схема выросла с 440 до 540 по высоте.
- Почему здесь: тикет просит Flow, «если меняется поток (`link.continue`)». Кто просит — страница (`link.md:406-407`:
  «the side with the windows asks») и код (`src/main/link/remote-calls.ts:328` зовёт `continueOver`); кто хранит —
  `link.md:404-405`. Почему «missed» входит сверху: первая раскладка дала 4 пересечения подписей «link.continue» и
  «missed events» при наведении на RemoteCalls и на Kept events.
- Без него: Under the hood говорил бы о коротком обрыве только текстом, а схема — о потоке без него.
- Требование: [Что делаем, пункт 3](../issues/09-topic-link.md#что-делаем)
- Риски и пробелы test-ов: пересечения подписей проверял временный скрипт `test-results/gr09/check-labels.mjs`,
  он не в репозитории; постоянного test-а на подписи Link нет (spec, решение 6). Реальная ширина текста в окне может
  отличаться от оценки 6.2 на символ.

## 3. Пятый шаг сцены: Acceptance и Schedules в окне Linked machine

Code: `src/renderer/guide/topics/link/spec.ts:45-47` · key lines: 47

```ts
    { caption: 'step4', blocks: ['window', 'access', 'project'] },
    // Acceptance and Schedules of the other Machine: the access level decides what the window may do.
    { caption: 'step5', blocks: ['window', 'access'] },
```

- Что делает: шаг 5 подсвечивает окно и доступ и говорит, что Acceptance показывает очередь той Machine, при Read only
  Pass и Fail неактивны, а Schedules только смотреть и при Full access можно Pause.
- Почему здесь: тикет разрешает «Шаг 4 или summary»; шаг выбран, потому что решает уровень доступа, а он на схеме
  есть. Источник — `link.md:320-322`, `:333-338`.
- Без него: находка `link-M1` осталась бы непокрытой.
- Требование: [Что делаем, пункт 1](../issues/09-topic-link.md#что-делаем)
- Риски и пробелы test-ов: что строка `step5` есть в обоих языках, держит `guide-content.test.tsx` (mutant с
  переименованным ключом — красный).

## 4. Источник Topic-а — последний commit страницы

Code: `src/renderer/guide/topics/link/topic.json:1-2` · key lines: 2

```json
{
  "sources": [{ "page": "docs/features/link.md", "sha": "475a8e55" }],
```

- Что делает: `scripts/guide-lag.mjs` больше не называет `link`: после `475a8e55` у страницы нет commit-ов.
- Почему здесь: тикет и бриф (решение 1 spec-а). Бриф просит sha commit-а страницы, тикет — базы PR-а; оба дают
  нулевое отставание, а `475a8e55` прямо называет версию, с которой сверено.
- Без него: Topic числился бы отстающим на 12 commit-ов.
- Требование: [Готово, когда](../issues/09-topic-link.md#готово-когда)
- Риски и пробелы test-ов: CI не видит старые commit-ы (fetch-depth 2), поэтому test проверяет только форму sha.

## 5. Что сознательно не меняли

- Общие файлы Guide, реестр, группы цветов: решение 5 spec-а.
- Находки low `link-L1` (Health check) и `link-L2` (причина обрыва в журнале): текст Under the hood и так 223 слова EN.
- Ссылки на будущие Topic-и `evidence-and-acceptance` и `schedules`: их ставит Ticket 23.

## 6. Как проверено

- 10 guide test-файлов по имени через `node scripts/vitest-electron.mjs` — exit 0, 196 test-ов.
- Mutant-ы: ключ `step5` в `ru.json` переименован — красный; `event-stream.ts` убран из `topic.json` — красный.
- `node scripts/guide-lag.mjs` — exit 0, `link` не назван. `pnpm typecheck`, `pnpm lint` — exit 0. Gate fast не
  запускался: по брифу он виснет на этом Mac.

## Проверить себя

1. Почему стрелка `link.continue` идёт из RemoteCalls этой Machine, а не из Link service на той стороне?
   Ответ: продолжить просит сторона с окнами; на ней `RemoteCalls` зовёт `continueOver`, а та сторона только отвечает.
   Строки: `src/renderer/guide/topics/link/spec.ts:95-95`
2. Зачем связь «missed events» входит в RemoteCalls сверху, а не в правую сторону, как `link.continue`?
   Ответ: справа её подпись лежала бы на подписи `link.continue`, когда горят обе — при наведении на любой из двух блоков.
   Строки: `src/renderer/guide/topics/link/spec.ts:96-96`
