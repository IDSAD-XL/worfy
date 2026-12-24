# Code story — worfy-polish 383: Связывание машин: адрес в открытом окне после смены сети, «Certificate changed» снимается, Offline называет причину

Kind: pr · Epic: worfy-polish · Ticket: 383 · PR: - · Language: ru

## 1. Что было не так

Открытое окно «Link a machine» после смены Wi-Fi показывало адрес, по которому машина уже не отвечает. Отметка «Certificate changed» оставалась на машине,
которая подключилась сама. Машина с другой версией протокола связи выглядела просто как «Offline».

- Требование: [Что происходит](../issues/383-связывание-машин-адрес-после-смены-сети-и-причина-offline.md#что-происходит)

## 2. Принятое соединение снимает отметку

Code: `src/main/link/service.ts:1262-1274` · key lines: 1264, 1270

```ts
    const record = this.store.byToken(upgrade.token)
    // The token and the certificate must both be the ones of one Linked machine.
    if (record === undefined || record.fingerprint !== upgrade.clientFingerprint) return UNAUTHORIZED
    return {
      // handleUpgrade calls back synchronously after this check, so the record is still current.
      accept: (ws) => {
        // The certificate checked above is the remembered one, and TLS made the client sign with its
        // key: this is that Machine, whatever another worfy answered at its old address.
        this.certificateProved(record.id)
        this.store.touch(record.id, { address: upgrade.remoteAddress })
        this.attach(ws, record, 'in', upgrade.remoteAddress)
      },
      abort: () => undefined,
```

- Что делает: сверяет token и fingerprint сертификата клиента с записью одной машины. Сошлись оба — `certificateProved` снимает отметку и строку этой машины в Health check. То же делает отказ по версии протокола: он приходит после сверки сертификата.
- Почему здесь: ticket просит снимать отметку, только если приём доказал, что это та самая машина. Доказательство — эта проверка: сертификат запомнен при связывании, а TLS 1.3 требует подписи его ключом.
- Без него: соединение открыто, а строка просит удалить машину и связать заново.
- Требование: [Что делаем](../issues/383-связывание-машин-адрес-после-смены-сети-и-причина-offline.md#что-делаем)
- Риски и пробелы test-ов: верный token с чужим сертификатом проверен, он получает 401 и отметку не снимает. Клиент с чужим сертификатом без его ключа не подставлялся: это проверяет TLS.

## 3. Опоздавший звонок не ставит отметку снова

Code: `src/main/link/service.ts:612-616` · key lines: 612, 613

```ts
    const kind = otherProtocol ? 'protocol' : first.kind
    if (kind === 'certificate-changed' && this.store.get(machineId) !== undefined && !this.isConnected(machineId)) {
      this.certificateChanged.add(record.id)
      this.health.certificateChanged(record)
      this.emit('certificate-changed', { id: record.id, name: record.name })
```

- Что делает: ставит отметку, только если к этому моменту с машиной нет открытого соединения и ни одно её имя не ответило отказом по версии.
- Почему здесь: звонок встречает чужой сертификат, потом пробует имена машины, до 10 секунд на шаг. За это время она могла подключиться сама.
- Без него: отметка появляется после соединения, и снять её уже нечему, пока соединение открыто.
- Требование: [Что делаем](../issues/383-связывание-машин-адрес-после-смены-сети-и-причина-offline.md#что-делаем)
- Риски и пробелы test-ов: открытое, но мёртвое соединение откладывает отметку до его обрыва по ping.

## 4. Смена сети доходит до окон

Code: `src/main/link/service.ts:1592-1596` · key lines: 1596

```ts
  const stopWatch = watchNetwork(
    ({ added, removed }) => {
      again(`the network of this Machine changed (${[...added.map((entry) => `+${entry}`), ...removed.map((entry) => `-${entry}`)].join(', ')})`)
      // An open "Link a machine" shows the addresses (src/main/ipc/link.ts).
      service.emit('addresses')
```

- Что делает: к прежним действиям при смене сети добавляет событие `addresses`; `src/main/ipc/link.ts` отвечает на него новым состоянием для окон.
- Почему здесь: ticket называет `service.ts` и `src/main/ipc/link.ts`; смену сети сервис здесь уже видит.
- Без него: старый адрес стоит, пока не сменится код.
- Требование: [Что делаем](../issues/383-связывание-машин-адрес-после-смены-сети-и-причина-offline.md#что-делаем)
- Риски и пробелы test-ов: смена одних адресов IPv6 сюда не попадает. Настоящая смена Wi-Fi не проверялась, интерфейсы в test-е подставлены.

## 5. Причина последнего звонка

Code: `src/main/link/connections.ts:242-250` · key lines: 248, 250

```ts
        const reason = messageOf(error)
        if (reason !== peer.lastError?.message) {
          const name = this.service.linkedMachines().find((machine) => machine.id === id)?.name
          this.log(`[link] a dial to Machine ${id}${name === undefined ? '' : ` (${name})`} failed: ${reason}`)
        }
        // Connected by itself while this dial ran: the failure is out of date, also once that connection closes.
        peer.lastError = this.service.isConnected(id)
          ? null
          : { message: reason, otherProtocol: isOtherProtocol(error) || (via !== undefined && peer.lastError?.otherProtocol === true) }
```

- Что делает: рядом с текстом для журнала хранит, отказала ли машина по версии протокола. Звонок по объявленному адресу (`via`) этот признак не снимает. Если машина за время звонка подключилась сама, причина не хранится.
- Почему здесь: ticket просит либо использовать `lastError()`, либо удалить. Объявить адрес может любой в сети, поэтому его неудача ничего не говорит о машине.
- Без него: подсказка пропадала бы от чужого объявления Bonjour, до следующего своего звонка.
- Требование: [Что делаем](../issues/383-связывание-машин-адрес-после-смены-сети-и-причина-offline.md#что-делаем)
- Риски и пробелы test-ов: ответ 400 подставлен сервером с ключом и сертификатом другой машины; настоящий worfy прежней версии не запускался.

## 6. Слова подсказки — свои

Code: `src/main/ipc/link.ts:202-202` · key lines: 202

```ts
export const OTHER_PROTOCOL_HINT = 'This machine answers, but it runs another version of worfy, so the two cannot connect. Update worfy on both computers.'
```

- Что делает: постоянный текст для строки машины, если последний звонок получил отказ по версии.
- Почему здесь: ticket запрещает показывать текст другой стороны и называет `src/main/ipc/link.ts` среди файлов; поле `hint` окно уже рисует.
- Без него: человек видит «Offline» и не узнаёт, что обе машины на связи и нужно обновить worfy.
- Требование: [Что делаем](../issues/383-связывание-машин-адрес-после-смены-сети-и-причина-offline.md#что-делаем)
- Риски и пробелы test-ов: на Windows эта подсказка вытесняет подсказку про firewall; порядок виден в коде, отдельного test-а нет.

## 7. Что сознательно не меняли

- Входящее соединение не снимает сообщение о потерянном файле секретов: оно не говорит, что токены этой стороны целы.
- Сервер по-прежнему отказывает по версии раньше, чем проверяет token, поэтому сторона, которой звонят, не знает, чья это версия.
- Правило, какие адреса считаются сменой сети, прежнее.
- Отказ по версии с запомненного адреса по-прежнему пропускает имена; отказ по имени перебор не кончает.

## 8. Как проверено

- `node scripts/vitest-electron.mjs test/contract/link-window-state test/contract/link-reconnect test/contract/link-connections --repeats 9` — exit 0.
- `node scripts/vitest-electron.mjs test/contract/link- test/unit/link- test/unit/machines- test/unit/docs` — exit 0.
- `pnpm lint` и `pnpm typecheck` — exit 0. 22 mutant-а красные.

## Проверить себя

### 1. Почему принятому соединению можно верить, а объявлению Bonjour нельзя?
Ответ: приём сверяет и token, и сертификат, запомненный при связывании, а ключ сертификата проверяет TLS. Объявление может послать любой в сети.
Строки: `src/main/link/service.ts:1262-1274`

### 2. Машина ответила отказом по версии, а потом кто-то объявил её по чужому адресу. Что станет с подсказкой?
Ответ: останется. Неудача звонка по объявленному адресу признак не снимает; его снимет соединение или свой звонок без ответа.
Строки: `src/main/link/connections.ts:242-250`
