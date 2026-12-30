# Code story — worfy-mobile 02: worfy знает, что связан телефон

Kind: pr · Epic: worfy-mobile · Ticket: 02 · PR: - · Language: ru

## 1. Что было не так

worfy считал связанный iPhone ещё одним компьютером: звонил ему, спрашивал его о Run-ах при старте Autopilot, ждал его после запуска, предлагал домом
для Assistant-а. А телефон подключается сам, порта не слушает и почти всегда не на связи.

- Требование: [Что получает человек](../issues/02-worfy-знает-что-это-телефон.md#что-получает-человек)

## 2. Кто из связанных — компьютер

Code: `src/main/link/service.ts:461-468` · key lines: 464, 467

```ts
  /**
   * The Linked machines that are computers, all but the phones (worfy-mobile ticket 02): those this side dials and waits
   * for, asks for their runs of Autopilot and for what waits there, and offers as a home of the Assistant. A phone does
   * none of it. Never for a right: the platform is what the other side says of itself.
   */
  linkedComputers(): LinkedMachineInfo[] {
    return this.linkedMachines().filter(({ platform }) => !isPhone(platform))
  }
```

- Что делает: отдаёт связанные Machine без телефонов.
- Почему здесь: ticket требует одну функцию рядом с `linkedMachines()`; кто какую берёт и почему, стоит таблицей в его «Итог».
- Без него: каждое место, которое звонит, ждёт или предлагает, проверяло бы платформу само.
- Требование: [Что строить, пункт 2](../issues/02-worfy-знает-что-это-телефон.md#что-строить)
- Риски и пробелы test-ов: новое место может взять `linkedMachines()` по привычке; test-ы держат только нынешние.

## 3. Платформа остаётся в записи

Code: `src/main/link/service.ts:1300-1311` · key lines: 1302, 1307, 1310

```ts
    const before = this.store.get(machineId)?.platform
    // One that names no platform any more, or one unknown here, stays what it was.
    const platform = hello.platform ?? before
    this.store.touch(machineId, {
      name: hello.name,
      ...(hello.port === null ? {} : { port: hello.port }),
      ...(platform === undefined ? {} : { platform }),
      ...(isPhone(platform) ? { lastSeen: this.now() } : {}),
    })
    // The `hello` this side sent when the connection opened did not know: it carried no addresses.
    if (isPhone(platform) && !isPhone(before)) this.helloAgain(machineId)
  }
```

- Что делает: по каждому `hello` сохраняет платформу, а у телефона ещё и время связи.
- Почему здесь: телефон чаще всего не на связи, и ticket требует читать платформу без неё; Machine называет себя в `hello`.
- Без него: после перезапуска worfy снова принял бы телефон за компьютер и звонил бы ему.
- Требование: [Что строить, пункт 1](../issues/02-worfy-знает-что-это-телефон.md#что-строить)
- Риски и пробелы test-ов: платформа — слова другой стороны. Чужая программа с токеном телефона может назваться компьютером; прав это не прибавит. Настоящий телефон не проверялся.

## 4. Адреса компьютера — только телефону

Code: `src/main/link/service.ts:1242-1244` · key lines: 1243

```ts
    // Whole whatever "Link through Tailscale" says: turned on later, the phone need not come home to learn the address.
    if (isPhone(this.store.get(connection.machineId)?.platform)) hello.addresses = this.addresses().slice(0, MAX_ADDRESSES)
    connection.send({ t: 'msg', name: helloMessage.name, payload: this.messages.outgoing(helloMessage, hello) })
```

- Что делает: кладёт в `hello` локальные адреса и адреса Tailscale, если на другом конце телефон.
- Почему здесь: `hello` уходит по соединению, которое уже прошло проверку сертификата и токена, а ticket требует отдавать адреса только телефону.
- Без него: телефон знал бы один адрес, который ввёл человек, и вне дома не нашёл бы компьютер.
- Требование: [Что строить, пункт 5](../issues/02-worfy-знает-что-это-телефон.md#что-строить)
- Риски и пробелы test-ов: test смотрит, что адресов нет ни в одной строке log-а и что другой компьютер их не получил; дорога через настоящий Tailscale не проверялась.

## 5. Телефон без порта

Code: `src/main/link/store.ts:21-25` · key lines: 23, 25

```ts
/**
 * The port in the record of a phone, which listens nowhere: `discard`, where nobody answers. Nobody dials it. A number,
 * not null: a build before worfy-mobile ticket 02, started again after an Update back, would set the whole list aside.
 */
export const PORT_OF_NONE = 9
```

- Что делает: даёт записи телефона порт, когда он своего не назвал.
- Почему здесь: ticket требует связывать телефон без порта, а прежняя сборка не читает запись без числа.
- Без него: после отката Update старая сборка отложила бы весь список Linked machine.
- Требование: [Что строить, пункт 3](../issues/02-worfy-знает-что-это-телефон.md#что-строить)
- Риски и пробелы test-ов: старая сборка не запускалась, test читает запись её правилом для порта.

## 6. Имя Session-а в Ask даёт main

Code: `src/main/asks/app.ts:118-128` · key lines: 121, 125

```ts
    // Found as the window finds it (sessionNodeOf, src/renderer/project-panel/in-work-sources.ts): the Node that names the
    // Session, the one its view is of, else the one a window made for it.
    name: (projectId, sessionId) => {
      if (app.orchestrator(projectId) === sessionId) return ORCHESTRATOR_TITLE
      const { nodes } = app.layout().get(projectId).layout
      const naming = nodes.find((node) => node.data.sessionId === sessionId)
      if (naming?.kind === ORCHESTRATOR_KIND) return ORCHESTRATOR_TITLE
      const id = naming?.id ?? app.list(projectId).find((view) => view.sessionId === sessionId || view.sdkSessionId === sessionId)?.nodeId ?? sessionNodeId(sessionId)
      const name = nodes.find((node) => node.id === id)?.data.name
      return typeof name === 'string' ? name : null
    },
```

- Что делает: ищет Node Session-а в Layout и берёт его имя.
- Почему здесь: Layout-а у телефона нет, а ticket требует то же имя, что раньше давало окно.
- Без него: в списке на телефоне вместо имени стоял бы id.
- Требование: [Что строить, пункт 6](../issues/02-worfy-знает-что-это-телефон.md#что-строить)
- Риски и пробелы test-ов: правило поиска стоит и здесь, и в окне; если одно изменится, имена разойдутся.

## 7. Что сознательно не меняли

Код связывания, сертификат, токен и уровни доступа те же: новая связь начинается с Off. Список платформ проверки в Acceptance прежний. Сон компьютера
при связанном телефоне решит Ticket 13, чат Assistant-а — Ticket 07. `scripts/ci-scope.mjs` не тронут: правка в `mobile/` лишних job-ов и так не запускает.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/link-phone.test.ts` — exit 0: настоящая связь двух и трёх сервисов на этой машине, старая сторона с новой в обе стороны.
- Восемь правил сломаны по очереди, каждый раз красный test.
- eslint изменённых файлов и проверка типов — exit 0.
- Machines, Settings, окно связи и Remove сняты в headless Chrome в обеих темах и просмотрены.
- Окно Electron, e2e и настоящий iPhone здесь не проверялись.

## Проверить себя

1. Телефон назвался в `hello` компьютером. Что он получит сверх прежнего?
   - Ответ: никаких прав. worfy начнёт зря ему звонить и ждать его при старте, а адресов больше не пришлёт: платформа решает только это.
   - Строки: `src/main/link/service.ts:463-467`
2. Почему `hello` уходит второй раз, когда Machine впервые назвалась телефоном?
   - Ответ: первый ушёл при открытии соединения, когда worfy ещё не знал о телефоне, и адресов в нём не было.
   - Строки: `src/main/link/service.ts:1309-1310`
3. Почему порт телефона — 9, а не пусто?
   - Ответ: сборка до этой требует число и при пустом порте отложила бы весь список; на порте 9 никто не отвечает, и новая сборка туда не звонит.
   - Строки: `src/main/link/store.ts:21-25`
