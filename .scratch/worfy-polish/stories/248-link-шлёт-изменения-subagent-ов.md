# Code story — worfy-polish 248: Link шлёт Linked machine изменения Subagent-ов, а не весь ответ

Kind: pr · Epic: worfy-polish · Ticket: 248 · PR: - · Language: ru

## 1. Что было не так

Окно этой Machine получает обновление Subagent-ов patch-ем: неизменный Subagent идёт индексом (ticket 216). Linked
machine на каждое обновление получала весь ответ, и main писал его в JSON для link-соединения. На fixture 247 это
1,4 MB и 2,0–4,9 ms при 100 Subagent-ах, 4,4 MB и 6,3–12,4 ms при 300, линейно; у долгой Session владельца транскрипты
Subagent-ов в разы больше. Условие — не сломать связь со сборкой того же `LINK_PROTOCOL_VERSION` 3 без этой правки.

- Требование: [Что происходит](../issues/248-link-шлёт-изменения-subagent-ов.md#что-происходит)

## 2. Machine говорит в `hello`, какие подписки принимает patch-ами

Code: `src/main/link/messages.ts:108-117` · key lines: 116

```ts
     * drop the other side asks to go on with it. Absent from a build before it, which cannot; a build before it drops the field.
     */
    stream: z.string().min(1).max(100).optional().catch(undefined),
    /**
     * The push subscriptions this Machine takes as patches (PATCHED_PUSHES, worfy-polish ticket 248): the other side sends
     * it only what changed of their answers. Absent from a build before it, which is sent each answer whole; a build
     * before it drops the field. A list it cannot read counts as none.
     */
    patches: z.array(z.string().min(1).max(200)).max(MAX_ACCEPTS).optional().catch(undefined),
  }),
```

- Что делает: новое необязательное поле `hello` — список `watch…`-каналов, изменения которых эта сборка принимает
  patch-ами. Сейчас в нём один `claudeHome.watchSubagents` (`PATCHED_PUSHES`). Список, который не прошёл схему,
  считается пустым (`.catch(undefined)`), как у полей `platform` и `stream`.
- Почему здесь: Ticket называет `src/main/link/messages.ts` в «Где в коде» (версия протокола). ADR-0079, пункт 4:
  версия поднимается, только когда меняется смысл существующего сообщения или кадра; новое необязательное поле
  `hello` его не меняет, и сборка старше отбрасывает незнакомое поле схемой `z.object`.
- Без него: отправитель не знает, понимает ли принимающая сторона patch; сборка до ticket 216 бросила бы такое
  событие как не подходящее под схему, и её окно перестало бы обновляться без объяснения.
- Требование: [Что делаем, пункт 2](../issues/248-link-шлёт-изменения-subagent-ов.md#что-делаем)
- Риски и пробелы test-ов: имя канала в `PATCHED_PUSHES` записано строкой, чтобы `messages.ts` не тянул схемы
  `src/shared/ipc/claude-home.ts`; совпадение с `claudeHomeWatchSubagents.name` проверяет новый test.

## 3. Список хранится по соединению и читается по тому, по которому идут события

Code: `src/main/link/service.ts:989-993` · key lines: 992

```ts
      push: (channel, payload) => stream.event(channel, payload),
      deliver: (channel, payload, out) => stream.deliver(channel, payload, out),
      // What the Machine said over the connection its events go over now: after a short drop, the next one.
      takesPatches: (watch) => this.patchesTaken.get(stream.over)?.has(watch) === true,
      local: () => this.localMachine(),
```

- Что делает: клиент Linked machine (`LinkSender.takesPatches`, `src/main/link/ipc-adapter.ts`) спрашивает сервис,
  что Machine сказала в последнем `hello` соединения, по которому сейчас идёт поток её событий. Каждый `hello`
  заменяет список; `hello` без поля даёт пустой (`service.ts:1047`). Соединение без `hello` — список не известен,
  ответ целиком.
- Почему здесь: так же сервис уже хранит `accepts` и платформу из `hello` (`accepted`, `announcedBy`); поток событий
  переходит на новое соединение после короткого обрыва (`EventStream.moveTo`, ticket 190), поэтому список берётся
  по `stream.over`, а не по соединению, на котором клиент был создан. Файлов `service.ts`, `ipc-adapter.ts`,
  `event-stream.ts` и `src/main/clients.ts` нет в «Где в коде»: решение, кто принимает patch, живёт в `hello`,
  а его знает только сервис связи.
- Без него: после `hello` сборки старше (или после перехода на соединение со сборкой старше) ей продолжали бы идти
  patch-и.
- Требование: [Что делаем, пункт 2](../issues/248-link-шлёт-изменения-subagent-ов.md#что-делаем)
- Риски и пробелы test-ов: короткий обрыв пройден test-ом на двух настоящих службах связи: patch, отправленный, пока
  соединения нет, хранится и приходит по следующему; собранный ответ равен полному чтению. Обрыв дольше
  `continueWithinMs`: сохранённый patch не приходит, а подписка нового epoch получает ответ целиком.

## 4. Push шлёт Linked machine patch, а patch, который не влез, — ответом целиком

Code: `src/main/push/handlers.ts:52-72` · key lines: 54, 64, 66, 67, 70

```ts
      const to: PushSend<T> = (update, out, given) => {
        // The subscriber has the answer of `given`, and a newer one is ok too: what changed is enough.
        const patch = (): PushPatch<P> | null =>
          patches === undefined || given?.result.ok !== true || !update.result.ok || given.version >= update.version ? null : { version: update.version, since: given.version, patch: patches.of(given.result.value, update.result.value) }
        if (client.deliver === undefined) {
          const changed = remote ? null : patch()
          return changed === null ? send(client, input, update) : patches?.send(client, input, changed)
        }
        // Over a connection: whether it fits, and when it is out (clients.ts).
        let fits = true
        const over = { send: (name: string, payload: unknown) => (fits = client.deliver?.(name, payload, out) ?? true) }
        // A Linked machine whose `hello` says it takes them (worfy-polish ticket 248); a patch the connection cannot carry goes as the answer whole.
        const changed = client.takesPatches?.(channel) === true ? patch() : null
        if (changed !== null) {
          patches?.send(over, input, changed)
          if (fits) return true
          fits = true
        }
        send(over, input, update)
        return fits
      }
```

- Что делает: условие patch-а для окна вынесено в `patch()` без изменений. Клиенту по соединению, который принимает
  patch-и этого канала, уходит patch против того ответа, который он получил последним (`given` scheduler-а). Если
  соединение его не взяло (`deliver` вернул false — больше `LINK_MAX_PAYLOAD`), уходит ответ целиком; он уже урезан
  `fitSubagentsAnswer` в чтении. Остальным клиентам по соединению — ответ целиком, как раньше.
- Почему здесь: здесь же решалось, что окно получает patch, а Linked machine — ответ целиком (комментарий к `patches`
  до правки). Ticket называет `src/main/push/scheduler.ts` — «patch-и подписки»; scheduler не менялся: он и раньше
  передавал каждой отправке `given`.
- Без него: стоимость обновления на main для Linked machine растёт с числом Subagent-ов — JSON всего ответа.
- Требование: [Что делаем, пункты 1 и 3](../issues/248-link-шлёт-изменения-subagent-ов.md#что-делаем)
- Риски и пробелы test-ов: patch строится из замаскированного и урезанного ответа, поэтому маскирование не меняется;
  неизменный Subagent остаётся тем же объектом благодаря кэшам `maskEach` и `cutOnce` (ticket 247). Новый secret
  растит таблицу маскирования, и такой patch несёт больше одного Subagent-а — верный, но крупнее. Сборка ответа на
  принимающей стороне — код окна из ticket 216 (`src/renderer/push.ts`); окно Linked machine в renderer этим
  тикетом не проверялось.

## 5. Что сознательно не меняли

- `LINK_PROTOCOL_VERSION` остаётся 3: подъём разорвал бы связь Mac и PC со сборками разного возраста до обновления
  обеих, а поле `hello` по ADR-0079 этого не требует.
- `src/main/link/connection.ts` (`deliver`, `sendEvent`) не тронут: он пишет в JSON то, что ему дали, и patch в
  2,5–6,7 KB вместо 1,4–4,4 MB снимает стоимость сам.
- Принимающая сторона не менялась: схема события `claudeHome.subagentsPushed` и окно уже понимают обе формы с ticket 216.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/contract/link-subagents-patches.test.ts` — до правки 3 test-а красные, 1
  (совместимость) зелёный; после — exit 0.
- `WORFY_MEASURE_SUBAGENTS=1 node scripts/vitest-electron.mjs test/contract/subagents-update-cost.test.ts` — exit 0:
  самый долгий блок обновления Linked machine с patch-ами 0,1–0,5 ms при 100 и 0,2–0,8 ms при 300 Subagent-ах.
- `node scripts/vitest-electron.mjs` на 101 файле test-ов, импортирующих тронутые модули, с `masking-link.test.ts` и
  `test-timeout-scale.test.ts` — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0. Gate fast не запускался: в брифе он запрещён на этом Mac.
- Мутанты: без ветки patch-ей для клиента по соединению, без замены слишком большого patch-а ответом целиком, `hello`
  без `patches`, который не сбрасывает прежний список, — каждый даёт красный test. Ещё один мутант — в
  `src/main/push/scheduler.ts`, который этот PR не меняет: scheduler запоминает `given` и после обновления, которое
  соединение не взяло. Он тоже даёт красный test. Без этой проверки следующий patch ссылался бы на ответ, которого у
  окна нет.

## Проверить себя

1. Почему версия протокола связи осталась 3, хотя Linked machine теперь получает событие другой формы?
   - Строки: `src/main/link/messages.ts:116-116`
   - Ответ: patch уходит только Machine, чей `hello` назвал подписку в `patches`; сборка старше поля не шлёт и получает
     ответ целиком, а новое необязательное поле `hello` по ADR-0079 версию не поднимает.
2. Patch оказался больше, чем несёт соединение. Что получит Linked machine и почему он не потеряется молча?
   - Строки: `src/main/push/handlers.ts:66-70`
   - Ответ: `deliver` вернул false, patch не ушёл, и тот же вызов шлёт ответ целиком, уже урезанный `fitSubagentsAnswer`.
3. После короткого обрыва события Linked machine идут по новому соединению. Чей `hello` решает, слать ли patch?
   - Строки: `src/main/link/service.ts:992-992`
   - Ответ: `hello` того соединения, по которому сейчас идёт поток событий (`stream.over`); пока он не пришёл, уходит ответ целиком.
