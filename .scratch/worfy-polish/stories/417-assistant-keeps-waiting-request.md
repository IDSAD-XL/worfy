# Code story — worfy-polish 417: Assistant: пункт о запросе, который ещё ждёт ответа, не закрывается чужим событием

Kind: pr · Epic: worfy-polish · Ticket: 417 · PR: - · Language: ru

## 1. Что было не так

Запрос фонового Subagent-а живёт дольше хода, а Assistant об этом не знал. Конец хода ставил «Finished its turn» на место «Needs permission: …», сообщение
человека и ответ на другой запрос закрывали пункт, Summary после конца хода о запросе молчал. Человек не видел, что его ждут.

- Требование: [Что происходит](../issues/417-assistant-keeps-waiting-request.md#что-происходит)

## 2. Что открыто, говорит сама Session

Code: `src/main/assistant/core/sources.ts:130-130` · key lines: 130

```ts
    const openOf = (item: AttentionItem): Said[] => (live(sessionId)?.openRequests() ?? []).filter((request) => askedIn.get(request.requestId) === item.id).map(askOf)
```

- Что делает: берёт открытые запросы у живой Session и оставляет те, что вошли в этот пункт.
- Почему здесь: ticket называет `sessionAttention` и требует источник правды `openRequests()`. `askedIn` хранит только место: в какой пункт попал запрос; открыт ли он, оттуда не читается.
- Без него: свой список открытых запросов мог бы разойтись с Session. Без `askedIn` ответ на сегодняшний запрос возвращал бы в список вчерашний, который человек отклонил.
- Требование: [Что делаем](../issues/417-assistant-keeps-waiting-request.md#что-делаем)
- Риски и пробелы test-ов: после перезапуска worfy запросов у Session нет, и старый пункт закрывает первый `init` возобновлённой Session (шаг 7).

## 3. Конец хода встаёт рядом, а не на место

Code: `src/main/assistant/core/attention-core.ts:209-210` · key lines: 210

```ts
    const today = file.items.filter((item) => item.condition === undefined && sameSubject(item.subject, event.subject) && dayOf(item.startedAt, this.timeZone()) === day)
    const glued = glue === undefined ? today[0] : (today.find((item) => glue.same(item)) ?? today.find((item) => !glue.apart(item)))
```

- Что делает: событие идёт в пункт дня о том же (запросы к запросам, ход к ходу). Такого нет — в другой пункт дня, если источник не велит оставить его в покое (`apart`): то, о чём он говорит, ещё верно, или человек отклонил или отложил пункт о ходе. Иначе получается новый пункт.
- Почему здесь: ticket называет `ingest`. Склейка дня живёт здесь; что считать «тем же» и что оставить в покое, говорит источник.
- Без него: «Finished its turn», ошибка и «The turn has gone quiet» стирали бы пункт о запросе, а запрос стирал бы пункт о тишине или молча уходил бы в отклонённую ошибку.
- Требование: [Что делаем](../issues/417-assistant-keeps-waiting-request.md#что-делаем)
- Риски и пробелы test-ов: остальные источники правило не передают, для них склейка прежняя. Ошибка после отложенного (snoozed) запроса теперь видна отдельным пунктом.

## 4. Ответ, отзыв и сообщение человека

Code: `src/main/assistant/core/sources.ts:186-188` · key lines: 187, 188

```ts
        // Withdrawn — its turn, its Subagent or the agent ended — nobody answered: the rest of what waits stands.
        if (event.type !== 'prompt' && (event.type === 'permission_resolved' ? event.decision : event.outcome) === 'cancelled') core.review(projectId, subject, byOpen(() => 'keep'))
        else core.resolve(projectId, subject, byOpen((item) => (item.kind === 'quiet' ? 'keep' : 'close')))
```

- Что делает: ответ или сообщение закрывает остальные пункты и условие ожидания, но не пункт с открытым запросом и не пункт о тишине, пока ход тих. Отозванный запрос закрывает только свой пункт.
- Почему здесь: ticket требует, чтобы ответ на фоновый запрос не закрывал `quiet`. Порядок событий Session (`src/main/agent/session.ts`): `result` и `error` идут раньше отзыва запросов.
- Без него: отзыв запроса сразу после `result` закрывал бы «Finished its turn» и снимал условие «Waits for you…», а после смерти агента закрывал бы пункт с её ошибкой.
- Требование: [Что делаем](../issues/417-assistant-keeps-waiting-request.md#что-делаем)
- Риски и пробелы test-ов: порядок событий держат test-ы на настоящей Session с fake agent; настоящий Claude Code не запускался.

## 5. Пункт называет другой открытый запрос

Code: `src/main/assistant/core/attention-core.ts:402-406` · key lines: 404

```ts
      // No news of the subject: the state stays, and so does the revision of a snoozed item, whose change ends a snooze
      // «until it changes» (../window/view.ts).
      Object.assign(item, { kind: next.kind, text: next.text }, item.state === 'snoozed' ? {} : { revision: next.revision })
      if (next.whole === undefined) delete item.whole
      else item.whole = next.whole
```

- Что делает: когда последний названный запрос закрыт, а другой открыт, пункт меняет текст. Состояние прежнее; у отложенного пункта прежней остаётся и `revision`.
- Почему здесь: ticket требует, чтобы отложенный пункт не всплывал из-за этих правил. Срок «until it changes» смотрит на `revision` (`src/main/assistant/window/view.ts`).
- Без него: пункт говорил бы о запросе, на который уже ответили, или закрылся бы при открытом втором.
- Требование: [Что делаем](../issues/417-assistant-keeps-waiting-request.md#что-делаем)
- Риски и пробелы test-ов: правило для `whole` и для `revision` держат отдельные test-ы; пробел не известен.

## 6. Session сменила id

Code: `src/main/assistant/core/sources.ts:118-121` · key lines: 120, 121

```ts
      // What comes from now on is of the new id. After /clear the requests are withdrawn next; one asked before a new
      // Session had its real id is told anew at the `init`.
      core.resolve(projectId, { kind: 'session', id: event.from, label: event.from })
      for (const request of live(sessionId)?.openRequests() ?? []) askedIn.delete(request.requestId)
```

- Что делает: закрывает пункты прежнего id. Запрос, заданный до настоящего id Session, получает пункт заново при `init`.
- Почему здесь: ticket требует test на /clear. Session сначала меняет id, потом отзывает запросы, поэтому их отзыв приходит уже под новым id.
- Без него: после /clear пункт «Needs permission» оставался бы открытым 14 дней.
- Требование: [Что делаем](../issues/417-assistant-keeps-waiting-request.md#что-делаем)
- Риски и пробелы test-ов: случай «запрос раньше настоящего id» нашёл test на fake Codex; бывает ли он на настоящем, не проверено.

## 7. После перезапуска worfy

Code: `src/main/assistant/core/sources.ts:155-157` · key lines: 157

```ts
        // What waited or was quiet when worfy quit went with that process. The message that resumes a Session does not
        // close it: until this `init` the Session goes by an id of its own.
        core.review(projectId, subject, byOpen((item) => (item.kind === 'quiet' && !quiet() ? 'close' : 'keep')))
```

- Что делает: при `init` закрывает пункты запросов, которых у Session уже нет, и пункт о тишине прежнего процесса.
- Почему здесь: первое ревью: сообщение человека в возобновлённой Session приходит под временным id (`pending-…`, `src/main/agent/session.ts`) и пункты настоящего id не трогает.
- Без него: «Needs permission» стоял бы без запроса до второго сообщения человека или 14 дней.
- Требование: [Что делаем](../issues/417-assistant-keeps-waiting-request.md#что-делаем)
- Риски и пробелы test-ов: test идёт на настоящей Session с fake agent через выход worfy и возобновление. До первого `init` мёртвый пункт ещё виден.

## 8. Summary перечитывает запросы в конце хода

Code: `src/main/assistant/summary/sessions.ts:104-106` · key lines: 105

```ts
  private openNow(id: string): OpenRequestNote[] {
    return (this.deps.sessions.find(id)?.openRequests() ?? []).flatMap(requestNotes)
  }
```

- Что делает: в конце хода, с `result` или без него, список открытых запросов берётся у Session, а не обнуляется.
- Почему здесь: ticket называет `take` и `turn` этого файла.
- Без него: запись Session в Summary говорила бы «ended its turn», хотя её запрос ждёт человека.
- Требование: [Что делаем](../issues/417-assistant-keeps-waiting-request.md#что-делаем)
- Риски и пробелы test-ов: ошибка агента и закрытие Session по-прежнему обнуляют список: Session снимает запросы сразу после этих событий.

## 9. Что сознательно не меняли

- Codex: ticket говорит, что у него запросы кончаются вместе с ходом. Это верно только для запроса главного агента; запрос Subagent-а Codex переживает ход, и пункт о нём остаётся, как у Claude Code. Поведение самого Codex не менялось.
- Отклонённый (dismissed) пункт о запросе молча забирает новые запросы до конца хода. Конец хода делает его пунктом «Finished its turn», и следующий запрос того же дня получает свой.

## 10. Как проверено

- `node scripts/vitest-electron.mjs --repeats 9` на пяти изменённых test-файлах: exit 0.
- 43 test-файла, которые читают `src/main/assistant/`: exit 0. `pnpm typecheck`, `pnpm lint`: exit 0.
- На коде до исправления 22 из 30 test-ов первой версии красные; test-ы правок ревью красные на первой версии. 36 mutant-ов красные.

## Проверить себя

### 1. Почему отзыв запроса не вызывает `core.resolve`, как ответ человека?
Ответ: Отзыв приходит сразу после `result` или `error`. `resolve` закрыл бы только что заведённый пункт и снял бы условие ожидания, хотя человек ничего не сделал.
Строки: `src/main/assistant/core/sources.ts:186-188`

### 2. Зачем нужен `askedIn`, если открытые запросы и так известны от Session?
Ответ: Session говорит, что открыто, но не в каком пункте это названо. Без этого отклонённый вчера запрос вернулся бы в сегодняшний пункт.
Строки: `src/main/assistant/core/sources.ts:130`
