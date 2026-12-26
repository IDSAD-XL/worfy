# Code story — worfy-polish 501: Правки после обрыва связи в Add project и закрытая страница входа в Codex

Kind: pr · Epic: worfy-polish · Ticket: 501 · PR: - · Language: ru

## 1. Что было не так

Connect терял ответ вместе со связью, человек правил форму и нажимал ещё раз, а Project открывался со старыми значениями без единого слова. Закрытую страницу входа в Codex нельзя было открыть снова до 10 минут. Два `project-connect` сразу теряли Project из Gate registry.

- Требование: [Что происходит и что делаем](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#что-происходит-и-что-делаем)

## 2. Форма, ушедшая в запись, запоминается

Code: `src/renderer/projects/ConnectProject.tsx:457-471` · key lines: 459, 465, 468

```tsx
    const write = (id: string) => {
      setWriteId(id)
      setSent({ given: draft, shown: draft })
      return followed(call('projects.connect.write', { root: folder.root, draft, writeId: id, ...(vendorAccounts === undefined ? {} : { vendorAccounts }) }), () => followWrite(id), () => true)
    }
    let id = writeId ?? crypto.randomUUID()
    let result = await (writeId === null ? write(id) : endOfWrite(id))
    // The end of the write before is of the form it was given; a write from here on has this one.
    let changed = writeId === null ? UNCHANGED : changedSince()
    if (result === null) {
      id = crypto.randomUUID()
      changed = UNCHANGED
      result = await write(id)
    }
    writeEnded(id, result, changed)
```

- Что делает: хранит отправленную форму рядом с `writeId` и отмечает, что ответ относится к другой форме. Если там ничего не записано, пишет текущую форму, и отметка снимается.
- Почему здесь: ticket называет `connect()`. Форма сравнивается через `fieldsSay`, которым диалог уже решает, есть ли правки, поэтому взятая назад правка не считается. Вторая копия, `shown`, меняется вместе с аккаунтом, который шаг аккаунтов выбрал сам: такой выбор — не правка человека.
- Без него: Project открывается со старыми значениями молча.
- Требование: [Что происходит и что делаем](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: после перезагрузки окна сравнивается форма, какой она была до неё; отправленная лежит в session storage вместе с остальным диалогом.

## 3. Пока конец записи неизвестен, форма не проверяется

Code: `src/renderer/projects/ConnectProject.tsx:350-356` · key lines: 351, 353

```tsx
  const check = async (next: ProfileDraft): Promise<void> => {
    if (writeId !== null) {
      // The write may have gone through: the Harness would call the name and the keys taken, by the person's own Project.
      setUnchecked(true)
      return
    }
    const seq = ++checkSeq.current
```

- Что делает: при непустом `writeId` проверка откладывается до ответа о той записи. Поэтому на форме нет ни замечаний, ни ошибки проверки, Connect активен, а внизу снова стоит сообщение об обрыве.
- Почему здесь: все правки и чтение аккаунтов идут через `check`. Настоящий `project-connect --check` после удавшейся записи отвечает «the name is taken» и двумя конфликтами registry: мешает Project самого человека.
- Без него: Connect неактивен после первой же правки, и конец записи не спросить. Так было до review: stand-in в test-е отвечал на `--check` всегда ok.
- Требование: [Что происходит и что делаем](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: опечатка, сделанная после обрыва, видна только после Connect. Если worfy там слишком старый и конца не скажет, следующая правка проверяется, и конфликт с собственным Project виден.

## 4. Что говорит диалог в конце записи

Code: `src/renderer/projects/ConnectProject.tsx:495-513` · key lines: 500, 507, 512

```tsx
    if (answer.status === 'added') {
      setUnchecked(false)
      const { name } = answer.project
      const said = [
        loaded ? `${name} was connected while this window loaded again.` : null,
        changed.person ? `${name} has the form as it was before the connection was lost. Later changes are not in it: make them in "Edit profile…".` : null,
        answer.notice,
      ].filter((line) => line !== null)
      onConnected({ project: answer.project, notice: said.length === 0 ? null : said.join(' '), state: answer.state })
    } else if (answer.status === 'refused' && answer.issues.length > 0 && answer.issues.every((issue) => issue.kind === 'write')) {
      // The write itself failed, the lock of another one included: no field is wrong, and Connect can be pressed again.
      setMessage({ error: true, text: answer.issues.map((issue) => issue.message).join('; ') })
    } else if (answer.status === 'refused' && changed.form) {
      setMessage({ error: false, text: 'The form as it was before the connection was lost was refused there, and nothing was written. "Connect" writes this one.' })
      // Whatever changed it has left it unchecked: it is checked now.
    } else if (answer.status === 'refused') {
      // The script has checked this very form.
      setUnchecked(false)
      setIssues(answer.issues)
```

- Что делает: называет поздние правки в notice; замечания прежней записи на изменённую форму не ставит, а проверяет её. Отказ самой записи (kind `write`) показывает внизу и оставляет Connect активным.
- Почему здесь: ticket просит notice и проверку текущей формы, а не молчаливую запись Profile. Ветка `write` нужна отказу по lock-у из шага 7: он просит повторить.
- Без него: Connect неактивен до правки, хотя поле, на которое жалуются, уже исправлено.
- Требование: [Что происходит и что делаем](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: поздние правки надо повторить руками; worfy их не переносит.

## 5. Второе нажатие открывает ту же страницу

Code: `src/main/ipc/vendors.ts:161-168` · key lines: 166

```ts
    defineHandler(vendorsStartLogin, ({ vendor }) => {
      const pending = running.get(vendor)
      if (pending !== undefined) {
        // As Integrations do (src/main/integrations/auth/oauth.ts, signIn): a browser that does not open now does not end
        // the sign-in in the page opened before.
        void attempts.get(vendor)?.openAgain?.().catch(() => undefined)
        return pending
      }
```

- Что делает: просит идущую попытку открыть её страницу ещё раз и отдаёт тот же ответ.
- Почему здесь: ticket называет это место и образец в Integrations. Через этот канал идут и Health check, и Settings → Vendors.
- Без него: Health check пишет, что страница открыта, а её нет.
- Требование: [Что происходит и что делаем](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: пока попытка только начинается, второе нажатие ничего не открывает: страница откроется сама. Настоящий Codex не запускался.

## 6. Только пока Codex ждёт эту страницу

Code: `src/main/vendors/codex/account.ts:273-280` · key lines: 278

```ts
  return {
    start: { kind: 'url', url },
    completed,
    cancel: () => cancel(new Error('the Codex sign-in was cancelled')),
    openAgain: async () => {
      if (!settled) await open()
    },
  }
```

- Что делает: открывает адрес начатого входа; после конца или отмены не делает ничего.
- Почему здесь: адрес знает только попытка, и наружу он не выходит. `open` прячет причину отказа браузера: система может процитировать в ней адрес.
- Без него: нажатие сразу после Cancel открывало бы страницу, ответа с которой никто не ждёт.
- Требование: [Что происходит и что делаем](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: причину, по которой браузер не открылся, человек больше не видит.

## 7. Чтение и запись registry — под lock-ом

Code: `harness/bin/project-connect:545-569` · key lines: 555, 565

```js
// Before the registry and the taken names are read: what they say must hold until the write.
let lock = null
if (mode === "write") {
    const made = !fs.existsSync(HARNESS_HOME)
    try {
        fs.mkdirSync(HARNESS_HOME, { recursive: true })
    } catch (e) {
        fail("", "write", `${e.message}: nothing was changed`)
        refuse()
    }
    lock = lockWrites()
    // A draft refused below leaves no Harness home behind; one with anything in it stays (rmdir). After the lock's
    // own end, which was registered first.
    if (made) {
        process.on("exit", () => {
            try {
                fs.rmdirSync(HARNESS_HOME)
            } catch {}
        })
    }
    if (lock.problem) {
        fail("", "write", lock.problem)
        refuse()
    }
}
```

- Что делает: берёт lock до чтения registry и держит его до конца commit-а; `--remove` делает то же. Перед qmd lock отпускается.
- Почему здесь: ticket называет чтение, запись и `--remove` и просит lock, как у `profile-set`.
- Без него: второй процесс пишет registry из своего старого чтения, и Project первого пропадает; test с двумя процессами это показал.
- Требование: [Что происходит и что делаем](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: на Windows случаи с двумя процессами пропускаются, там node не запускает shell stub для git; занятый lock и lock убитого процесса проверяются и там.

## 8. Один lock на два script-а

Code: `harness/lib/write-lock.cjs:172-183` · key lines: 174, 181

```js
        if (ino === null) continue
        // Taken over: try at once. Not taken over (another waiter claimed it, or it changed): wait as for a live lock.
        if ((age > staleMs || (deadOwner && processGone(token))) && clearStale(token, ino)) continue
        if (!waited) {
            waited = true
            // A test may release the lock at this point: try again at once, before the deadline is looked at.
            stopPoint("waiting")
            continue
        }
        if (Date.now() >= deadline) return null
        pause(100)
    }
```

- Что делает: ждёт живой lock до срока и снимает брошенный. Нового здесь только `deadOwner`: lock процесса, которого уже нет, снимается сразу.
- Почему здесь: это lock из `profile-set`, перенесённый в общий файл. `deadOwner` включён только у `project-connect`: worfy убивает его при выходе.
- Без него: после выхода worfy посреди подключения следующее ждало бы до минуты и отказывало.
- Требование: [Что происходит и что делаем](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если номер убитого процесса уже занят другим, lock снимется по возрасту, через минуту.

## 9. Что сознательно не меняли

`FirstRunChecks.tsx` не менялся: второе нажатие он и раньше отправлял в main. В Settings → Vendors новой кнопки нет: пока строка ждёт ответа, там Cancel, а после закрытия Settings кнопка входа снова на месте. Поле qmd дописывается в последний commit Harness home, как раньше.

- Требование: [Что происходит и что делаем](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#что-происходит-и-что-делаем)

## 10. Как проверено

- Прежний код: 9 красных test-ов в четырёх файлах и 9 красных строк в `project-connect.test.sh`, exit 1.
- 20 mutant-ов красные; два из них сначала выжили, test-ы дополнены.
- После review: stand-in отвечает конфликтами настоящего script-а, и на прежнем коде 4 test-а красные. Ещё 21 mutant красный. Из трёх, что сначала выжили, один получил test, а два показали лишние строки, они убраны.
- 54 test-файла тронутых модулей: exit 0. Изменённые файлы с `--repeats 9`: exit 0.
- `project-connect.test.sh`, три test-а `profile-set`, `plugin-neutral.test.sh`, `pnpm typecheck`, eslint изменённых файлов, `check-feature-docs`: exit 0.

- Требование: [Готово, когда](../issues/501-edits-after-a-lost-connect-and-closed-codex-page.md#готово-когда)

## Проверить себя

### 1. Человек поправил команду после обрыва, а запись там не дошла до конца. Что окажется в Profile и что скажет notice?
Ответ: поправленная команда: `endOfWrite` отвечает null, пишется текущая форма, и notice о поздних правках молчит.
Строки: `src/renderer/projects/ConnectProject.tsx:462-471`

### 2. Почему lock берётся до проверки, занято ли имя, а не перед самой записью?
Ответ: registry пишется из того чтения, что было при проверках; взятый позже lock пропустил бы чужую запись между ними.
Строки: `harness/bin/project-connect:545-569`
