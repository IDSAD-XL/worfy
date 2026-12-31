# Code story — worfy-mobile 17: `home` — одно чтение на компьютер

Kind: pr · Epic: worfy-mobile · Ticket: 17 · PR: - · Language: ru

## 1. Что было не так

Чтобы показать список Project-ов, телефон делал бы на каждый пять вызовов и больше: на 20 Project-ов больше ста, и среди ответов целая история чатов и все Ticket-ы. Одного короткого ответа не было.

- Требование: [Что строить](../issues/17-home-одно-чтение-на-компьютер.md#что-строить)

## 2. Кто получает ответ и чем он держится

Code: `src/main/ipc/home.ts:24-37` · key lines: 29, 30, 36

```ts
export function homeHandlers(push: PushScheduler, parts: () => HomeParts): HandlerModule {
  const handlers = pushHandlers(push, {
    channel: homeWatch.name,
    source: () => {
      const app = parts()
      const keeper = new HomeKeeper(homeSources(app), app.sessions, () => push.touch(HOME_TOPIC), app.timing?.clock)
      return { topics: [HOME_TOPIC], read: (fresh) => keeper.read(fresh), pace: () => keeper.pace(), closed: () => keeper.closed() }
    },
    send: (target, _input, update) => emit(target, homePushed, update),
    patches: { of: homePatchOf, send: (target, _input, patch) => emit(target, homePushed, patch) },
  })
  const phoneOnly = ({ event }: { event: { readonly sender?: unknown } }): void => {
    if (!(event.sender instanceof LinkSender) || !event.sender.isPhone) throw new Error(PHONE_ONLY)
  }
```

- Что делает: первая подписка заводит один keeper на все телефоны, последняя его кончает. Окну и второму компьютеру отказано.
- Почему здесь: Ticket называет `src/main/push/`: он сам шлёт не чаще раза в секунду, не повторяет одинаковое и кончает подписку, когда доступ забрали.
- Без него: каждый телефон читал бы компьютер сам, а без телефона чтение шло бы впустую.
- Требование: [Готово, когда](../issues/17-home-одно-чтение-на-компьютер.md#готово-когда)
- Риски и пробелы test-ов: телефон — это платформа, которую назвала другая сторона. Компьютер, назвавшийся телефоном, получит то, что и так может прочесть.

## 3. Что читается снова и что шлётся

Code: `src/main/home/keeper.ts:116-137` · key lines: 120, 121, 126, 127

```ts
  private async project(listed: HomeListed, fresh: boolean, since: number): Promise<HomeProject> {
    const { id } = listed
    const before = this.kept.get(id)
    const why = fresh ? 'all' : this.dirty.get(id)
    if (before !== undefined && why === undefined) return before.project
    if (before !== undefined && why === 'motion' && this.waits(before)) return before.project
    // A change from here on is of the next read.
    this.dirty.delete(id)
    const next = await this.build(listed, fresh, since)
    if (before !== undefined) {
      if (isDeepStrictEqual(before.project, next)) return before.project
      if (isDeepStrictEqual(withoutMotion(before.project), withoutMotion(next)) && this.waits(before)) {
        if (!this.dirty.has(id)) this.dirty.set(id, 'motion')
        return before.project
      }
    }
    if (this.ended) return next
    const kept = { project: next, since: this.now() }
    this.kept.set(id, kept)
    this.built.push(kept)
    return next
  }
```

- Что делает: строит заново только Project, о котором сказал источник. Не изменился — возвращает тот же объект, и в patch идёт одно его место. Если чаты только сделали следующий шаг, прошлый Project стоит 5 секунд.
- Почему здесь: `patchOf` узнаёт неизменившееся по объекту, поэтому решать надо там, где объект делается.
- Без него: один занятый чат посылал бы свой Project каждую секунду, а каждое изменение читало бы все 20.
- Требование: [Готово, когда](../issues/17-home-одно-чтение-на-компьютер.md#готово-когда)
- Риски и пробелы test-ов: 5 секунд проверены на подставных часах, не на настоящей связи. `build` проверяет каждый Project по его схеме отдельно: негодный идёт с одним именем и не губит ответ об остальных.

## 4. Тексты сначала скрыты, потом обрезаны

Code: `src/main/home/project.ts:95-105` · key lines: 98, 99, 100, 104

```ts
function nowLine(step: ChatStep | null, text: LinkedText): string | null {
  if (step === null) return null
  const masked = text((mask) => {
    if ('text' in step) return mask(step.text)
    const tool = mask(step.tool)
    const argument = mainArgument(maskedData(step.input, mask)).replace(/\s+/g, ' ').trim()
    return argument === '' ? tool : `${tool}: ${argument}`
  })
  const line = 'text' in step ? lastLine(masked) : masked
  return line === null ? null : cut(line, HOME_NOW_MAX)
}
```

- Что делает: вход вызова скрывается как данные, вместе с ключами, и только потом из него берётся главный аргумент. Имя tool-а тоже скрыто. Ответ скрывается целиком, потом берётся его последняя строка.
- Почему здесь: так же делает чат на Linked machine. Те же слова держит test, который сравнивает оба.
- Без него: в `{"password":"два слова"}` без ключа значение не похоже на пароль, а строка таблицы без её заголовка — просто слово.
- Требование: [Готово, когда](../issues/17-home-одно-чтение-на-компьютер.md#готово-когда)
- Риски и пробелы test-ов: целиком скрывается до 100 000 знаков, это около 10 ms. О более длинном видно только, что ответ был. Имена Project-а, Epic-а и Schedule-а идут как есть.

## 5. Медленный источник никого не держит

Code: `src/main/home/sources.ts:187-210` · key lines: 187, 191, 197, 201

```ts
    if (source.reading) return last()
    const { late } = source
    source.late = null
    const began = count()
    if (late === began && !freshly) return last()
    source.reading = true
    let over = false
    const answer = (async () => read())().then(
      (value) => {
        source.reading = false
        if (began === count() || source.known === undefined) source.known = { value }
        if (over) {
          source.late = began
          // Of a listening that ended nobody hears.
          if (heard.sources === sources) tell?.(projectId)
        }
        return value
      },
      (error: unknown) => {
        source.reading = false
        log(`[home] ${what} could not be read`, error)
        return last()
      },
    )
```

- Что делает: ответ ждёт все источники вместе 2 секунды. Кто не успел или упал, показан тем, что было известно последним. Опоздавший ответ сам просит собрать Project снова.
- Почему здесь: через `within` идут Ask-и, Ticket-ы, Autopilot, журналы, spec и transcript, то есть всё, чего ждёт ответ.
- Без него: один зависший transcript держал бы страницу со всеми Project-ами, а упавшее раз чтение не повторилось бы.
- Требование: [Готово, когда](../issues/17-home-одно-чтение-на-компьютер.md#готово-когда)
- Риски и пробелы test-ов: телефон не видит, что показанное — прошлое. Источник, который не отвечает никогда, занимает своё место до конца подписки.

## 6. Results читаются без слежения

Code: `src/main/home/sources.ts:359-380` · key lines: 361, 363, 368, 378

```ts
    const round = async (): Promise<void> => {
      for (const { id } of projects()) {
        if (stopped) return
        try {
          const all = await parts.results(id)
          if (stopped) return
          // One whose time is not known is not among the newest.
          const results = all.slice(0, HOME_MAX.results).flatMap(({ id: result, kind, title, at: text }) => {
            const at = timeOf(text)
            return at === null ? [] : [{ id: result, kind, title, at }]
          })
          const same = JSON.stringify(into.get(id) ?? []) === JSON.stringify(results)
          into.set(id, results)
          if (!same) tell?.(id)
        } catch (error) {
          log(`[home] the Results of ${id} could not be read`, error)
        }
      }
      if (stopped) return
      timer = setTimeout(() => void round(), parts.timing?.resultsAgainMs ?? RESULTS_AGAIN_MS)
      timer.unref?.()
    }
```

- Что делает: читает Results одного Project-а за другим при подписке и через 5 минут после конца круга.
- Почему здесь: Ticket велел сначала измерить цену. Слежение за 20 Project-ами заняло главный поток на 1 648 ms против 806 ms у чтения и оставило 242 handle-а.
- Без него: либо список без Results, либо телефон в кармане держит слежение за папками всех Project-ов.
- Требование: [Итог](../issues/17-home-одно-чтение-на-компьютер.md#итог)
- Риски и пробелы test-ов: новый Result приходит с опозданием до 5 минут. Замер — на одном Mac, и test-а замера в репозитории нет.

## 7. Какой run показан

Code: `src/main/home/run.ts:32-39` · key lines: 35, 37, 38

```ts
export function showsRun({ state, failureAsks, now }: Pick<RunSources, 'state' | 'failureAsks' | 'now'>): boolean {
  if (state.status !== 'stopped') return true
  // One that goes on by itself in a moment asks nobody.
  if (state.cutOff !== undefined) return state.cutOff.goesOn !== true
  if (state.reason === null) return false
  if (BY_YOU.has(state.reason)) return state.ended === undefined || now - state.ended.at < STOPPED_SHOWN_MS
  return stopAsks(state.reason) && failureAsks
}
```

- Что делает: показывает run, который идёт, и остановленный, который кто-то может продолжить.
- Почему здесь: spec называет поле `run` и состояние Stopped, но не говорит, сколько его показывать. 24 часа для остановленного человеком выбрал implementer.
- Без него: Project, где Autopilot остановили месяц назад, навсегда остался бы Stopped.
- Требование: [Что строить](../issues/17-home-одно-чтение-на-компьютер.md#что-строить)
- Риски и пробелы test-ов: граница в 24 часа — выбор, а не измерение.

## 8. Телефон читает ответ более нового worfy

Code: `src/shared/home/read.ts:27-32` · key lines: 29, 31

```ts
const asks = z.array(z.unknown()).catch([]).transform((all): HomeAsk[] => all.flatMap((each): HomeAsk[] => {
  const known = askSchema.safeParse(each)
  if (known.success) return [{ ...known.data, known: true }]
  const shown = strange.safeParse(each)
  return shown.success ? [{ ...shown.data, known: false }] : []
}))
```

- Что делает: Ask незнакомого вида остаётся в списке с заголовком и текстом и пометкой `known: false`.
- Почему здесь: приложение и worfy обновляются врозь. main шлёт по строгой схеме, а терпимо читает только телефон.
- Без него: одно новое слово в одном Ask-е — и телефон не показал бы ни одного Project-а.
- Требование: [Готово, когда](../issues/17-home-одно-чтение-на-компьютер.md#готово-когда)
- Риски и пробелы test-ов: Project без id, имени или папки отклоняет весь ответ, потому что patch называет Project-ы по месту. Экрана пока нет, его строит Ticket 04.

## 9. Что сознательно не меняли

- Второй компьютер этот ответ не получает: у него есть каналы каждого Project-а.
- Список Results в окне worfy работает как раньше: его части только вынесены в общую функцию.
- Что телефон уже видел, worfy не хранит: это помнит сам телефон.

## 10. Как проверено

- `test/unit/home-limits.test.ts`, `test/unit/home-shared.test.ts`, `test/unit/home-read.test.ts`, `test/contract/link-home.test.ts`, `test/contract/home-app.test.ts`, каждый с `--repeats 9` — exit 0.
- Размер на 20 Project-ах: ответ 54 519 байт, patch с одним обычным Project-ом 3 423.
- Сценарий `home` главного потока, 20 Project-ов и ответы по 100 000 знаков: p99 2,6–5,8 ms, самая долгая остановка 25–33 ms на свободном Mac, exit 0. Он краснеет, когда Project стоит вдесятеро дороже и когда при каждом чтении строятся все 20.
- После review проверены ещё 25 mutant-ов, все красные; трое сначала выжили, и для них добавлены test-ы.
- Не проверены: телефон, настоящая сеть, Windows, e2e.

## Проверить себя

1. Агент в чате делает шаг каждую секунду. Через две секунды в том же Project-е появляется вопрос человеку. Когда телефон его увидит?
   - Ответ: при ближайшем чтении, не позже чем через секунду. Вопрос меняет не только движение, поэтому 5 секунд его не держат.
   - Строки: `src/main/home/keeper.ts:121-127`
2. Почему `project` возвращает прежний объект, хотя новый с теми же полями уже построен?
   - Ответ: patch узнаёт неизменившийся Project по самому объекту. Новый объект ушёл бы на телефон целиком.
   - Строки: `src/main/home/keeper.ts:126-126`
3. Последний телефон отключился посреди круга чтения Results. Что останется?
   - Ответ: ничего. Круг смотрит на `stopped` до и после каждого чтения и таймера больше не заводит.
   - Строки: `src/main/home/sources.ts:361-378`
