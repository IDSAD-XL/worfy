# Code story — worfy-polish 308: Черновик и очередь, попавшие в другую Session, не теряют значения Masking

Kind: pr · Epic: worfy-polish · Ticket: 308 · PR: #3302 · Language: ru

## 1. Что было не так

Черновик и очередь остаются на Node и держат placeholder-ы, а таблица значений привязана к id Session. Новая Session на том
же Node начинала с пустой таблицы: `‹EMAIL_1›` черновика ничего не значил, а потом доставался другому человеку.

- Требование: [Что происходит](../issues/308-черновик-и-очередь-в-session-с-другой-таблицей-masking.md#что-происходит)

## 2. Новая Session берёт таблицу последней Session своего Node

Code: `src/main/agent/session/masking.ts:855-870` · key lines: 856, 859, 862

```ts
  private takeOver(id: string, table: PlaceholderTable): void {
    const last = this.node === undefined ? null : (this.deps.store.sessionOfNode?.(this.node) ?? null)
    if (last !== null && (last.vendor !== this.vendor || last.id !== id)) {
      const before = JSON.stringify(table.snapshot())
      table.takeOver(this.deps.store.table(last).snapshot())
      if (JSON.stringify(table.snapshot()) !== before) {
        try {
          this.save(id, table)
        } catch (error) {
          console.warn('[masking] could not save the table of the Node’s last Session for the new one', error)
          return
        }
      }
    }
    this.tookOver = true
  }
```

- Что делает: находит последнюю Session Node с таблицей, добавляет её таблицу к своей и сохраняет под своим id. Registry вызывает это при старте Session, до первого обращения.
- Почему здесь: main не знает, есть ли черновик, он живёт в renderer; поэтому таблицу берёт каждая новая Session Node. Копию таблицы прежней Session требует Ticket.
- Без него: «Send as is» в новой Session отдаёт модели bob вместо alice.
- Требование: [Что делаем](../issues/308-черновик-и-очередь-в-session-с-другой-таблицей-masking.md#что-делаем)
- Риски и пробелы test-ов: копия есть у каждой Session, и файл растёт; замер и предел стоят в `shortcut:` у `MaskingStore`. Если диск не принял запись, таблица верна в памяти, и следующий вызов пробует снова.

## 3. Две таблицы складываются, и свои значения важнее

Code: `src/shared/masking/placeholders.ts:111-125` · key lines: 114, 123

```ts
  takeOver(snapshot: PlaceholderTableSnapshot): void {
    for (const placeholder of snapshot.foreign) if (!this.values.has(placeholder)) this.foreign.add(placeholder)
    for (const [placeholder, value] of Object.entries(snapshot.values)) {
      if (this.values.has(placeholder)) continue
      const parsed = parsePlaceholder(placeholder)
      if (parsed === null) {
        this.foreign.add(placeholder)
        continue
      }
      this.values.set(placeholder, value)
      const key = `${VALUE_TYPES[parsed.type]}:${normalized(parsed.type, value)}`
      if (!this.byValue.has(key)) this.byValue.set(key, placeholder)
      this.counts.set(parsed.type, Math.max(this.counts.get(parsed.type) ?? 0, parsed.number))
    }
  }
```

- Что делает: чужие placeholder-ы получают прежние значения, счётчик номеров поднимается выше обеих таблиц. Placeholder, который уже есть, не меняется.
- Почему здесь: на этом же коде теперь стоит `restore`: восстановить таблицу значит добавить её к пустой.
- Без него: Orchestrator, вернувшийся к прежнему разговору после новой Session Autopilot-а, не знал бы того, что вставили за это время.
- Требование: [Готово, когда](../issues/308-черновик-и-очередь-в-session-с-другой-таблицей-masking.md#готово-когда)
- Риски и пробелы test-ов: если обе таблицы дали один номер разным значениям, остаётся значение разговора, который продолжают: его видела модель.

## 4. Node помнит, чья таблица была последней

Code: `src/main/agent/session/masking.ts:873-881` · key lines: 874, 876

```ts
  private noteNode(id: string, table: PlaceholderTable): void {
    if (this.node === undefined || !this.tookOver || this.notedAs === id || empty(table)) return
    try {
      this.deps.store.noteNode?.(this.node, { vendor: this.vendor, id })
      this.notedAs = id
    } catch (error) {
      console.warn('[masking] could not note the Session on its Node', error)
    }
  }
```

- Что делает: пишет в store id этой Session как последней на Node. Без таблицы и до того, как копия сохранена, не пишет.
- Почему здесь: Node хранит id Session только после её первого хода, а черновик может появиться раньше; это второй путь Ticket-а.
- Без него: после перезапуска worfy таблицу Session без хода не найти.
- Требование: [Что происходит](../issues/308-черновик-и-очередь-в-session-с-другой-таблицей-masking.md#что-происходит)
- Риски и пробелы test-ов: Session, начатая прежней версией worfy, называет себя на Node, когда её продолжили в новой.

## 5. Чистка не трогает таблицу, на которую смотрит Node

Code: `src/main/masking/store.ts:228-233` · key lines: 230

```ts
      // Asked after the wait: a Session may have come to a Node meanwhile.
      const nodes = this.nodesOf(session)
      if (left || nodes.some((node) => staysOrUnknown(stays, node))) continue
      for (const node of nodes) this.secrets.delete(nodeKey(node))
      this.secrets.delete(key)
      dropped.push(session)
```

- Что делает: таблица без transcript-а остаётся, пока Node на Canvas. Node удалён или в архиве — уходит вместе с записью о нём.
- Почему здесь: `pruneWithoutHistory` назван в «Где в коде». Удалённый и архивный Node черновиков уже не имеет.
- Без него: таблица Session без хода исчезала бы через час, при следующем старте worfy.
- Требование: [Что делаем](../issues/308-черновик-и-очередь-в-session-с-другой-таблицей-masking.md#что-делаем)
- Риски и пробелы test-ов: Project вне списка проверить нельзя, и его таблицы остаются: Project может вернуться вместе с черновиками.

## 6. Send as is в переданной очереди

Code: `src/main/agent/session/masking.ts:790-794` · key lines: 791, 793

```ts
  private sameValue(placeholder: string, id: string | null, { masker, id: other }: NonNullable<CarriedMasking['maskedIn']>): boolean {
    if (masker === this || (other !== null && other === id)) return true
    const value = other === null ? undefined : masker.tableOf(other).valueOf(placeholder)
    return value !== undefined && value === this.tableFor(id).valueOf(placeholder)
  }
```

- Что делает: сообщение из очереди прежней Session открывает placeholder, только если здесь он значит то же самое.
- Почему здесь: раньше сравнивался id таблицы, и в новой Session не открывалось ничего.
- Без него: человек отправил значение как есть, а модель получила бы placeholder.
- Требование: [Готово, когда](../issues/308-черновик-и-очередь-в-session-с-другой-таблицей-masking.md#готово-когда)
- Риски и пробелы test-ов: выбор «Send as is» не переживает перезапуска worfy, как и раньше: тогда уходит placeholder.

## 7. Строка для модели, когда замаскирован только файл

Code: `src/main/agent/session/masking.ts:780-782` · key lines: 781

```ts
  private isMaskedCopy(path: string): boolean {
    return dirname(dirname(path)) === this.deps.copiesDir
  }
```

- Что делает: узнаёт замаскированную копию файла по её папке, а не по списку копий, которые сделал этот masker.
- Почему здесь: копия из переданной очереди сделана прежним masker-ом; новый её не знал и не пояснял модели placeholder-ы.
- Без него: модель читает файл с `‹EMAIL_1›` и не знает, что значение скрыто намеренно.
- Требование: [Итог](../issues/308-черновик-и-очередь-в-session-с-другой-таблицей-masking.md#итог)
- Риски и пробелы test-ов: в папку копий пишет только Masking; файл, который человек сам приложит оттуда, тоже копия, и строка к нему верна.

## 8. Что сознательно не меняли

- `drafts.ts`, поле ввода и каналы: renderer не сообщает main о черновиках.
- Fork from here: своя копия по правилам 304, с отказом при ошибке. Новая Session при ошибке не отказывает.
- Session без Node, run расписания, свежий Node и другой Project начинают с пустой таблицы.

## 9. Как проверено

- Новые test-ы на прежнем коде — exit 1, 15 из 19 красные на Claude Code и на Codex; на новом — exit 0.
- `node scripts/vitest-electron.mjs test/contract/masking-next-session.test.ts test/contract/masking-store.test.ts test/contract/app-registry-masking.test.ts test/contract/node-sessions.test.ts test/contract/masking-send.test.ts --repeats 9` — exit 0.
- 27 mutant-ов — все красные; четыре сначала выжили, test-ы для них усилены. Ещё одного нашло review: строка для модели после взятой таблицы. `pnpm lint`, `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Почему таблицу берёт и Session, у Node которой нет черновика?
Ответ: main о черновиках не знает, а ошибиться можно только в одну сторону: лишняя копия стоит места, пропущенная отдаёт модели чужое значение.
Строки: `src/main/agent/session/masking.ts:855-870`

### 2. Диск не принял копию таблицы при старте. Почему значения не потеряются при следующей смене Session?
Ответ: пока копия не сохранена, Node называет прежнюю Session, чья таблица на диске цела.
Строки: `src/main/agent/session/masking.ts:873-881`

### 3. Очередь попала в Session, где `‹EMAIL_1›` значит другого человека. Что получит модель от «Send as is»?
Ответ: placeholder: значения в двух таблицах разные, и он не открывается.
Строки: `src/main/agent/session/masking.ts:790-794`
