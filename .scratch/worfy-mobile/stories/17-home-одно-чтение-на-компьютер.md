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
      const keeper = new HomeKeeper(homeSources(app), app.sessions, () => push.touch(HOME_TOPIC))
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

Code: `src/main/home/keeper.ts:105-126` · key lines: 109, 110, 115, 116

```ts
  private async project(listed: HomeListed, fresh: boolean): Promise<HomeProject> {
    const { id } = listed
    const before = this.kept.get(id)
    const why = fresh ? 'all' : this.dirty.get(id)
    if (before !== undefined && why === undefined) return before.project
    if (before !== undefined && why === 'motion' && this.waits(before)) return before.project
    // A change from here on is of the next read.
    this.dirty.delete(id)
    const next = homeProjectOf(listed, await this.factsOf(listed, fresh), this.sessions())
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
- Риски и пробелы test-ов: 5 секунд проверены на подставных часах, не на настоящей связи.

## 4. Тексты сначала скрыты, потом обрезаны

Code: `src/main/home/project.ts:66-73` · key lines: 67, 69, 71

```ts
export function homeProjectOf(project: { readonly id: string; readonly name: string; readonly path: string }, facts: HomeFacts, sessions: MaskedSessions): HomeProject {
  return linkedAnswer(sessions, (textsOf) => {
    const ofProject = textsOf({ id: null, cwd: project.path })
    const title = (text: string, by: LinkedText = ofProject): string => cut(by((mask) => maskedQuote(mask, withoutCutWord(text))), HOME_TITLE_MAX)
    const chat = ({ nodeId, sessionId, sdkSessionId, kind, title: named, state, at, tasks, step, cwd }: ChatFacts): HomeChat => {
      const own = textsOf({ id: sessionId ?? sdkSessionId, cwd })
      return { nodeId, sessionId, sdkSessionId, kind, title: title(named, own), state, at, now: nowLine(step, own), tasks }
    }
```

- Что делает: заголовок и `now` чата скрываются по таблице его Session-а, заголовки Ticket-ов и Results — по детекторам Project-а. Обрезка до 120 знаков — после.
- Почему здесь: это общий Masking ответов для Linked machine; второго списка правил нет, как и требовал brief.
- Без него: значение, разрезанное на 120-м знаке, Masking уже не узнал бы, и начало ушло бы на телефон.
- Требование: [Готово, когда](../issues/17-home-одно-чтение-на-компьютер.md#готово-когда)
- Риски и пробелы test-ов: имена Project-а, Epic-а и Schedule-а идут как есть, как в других ответах. Ask-и скрывает их hub, здесь они уже готовы.

## 5. Results читаются без слежения

Code: `src/main/home/sources.ts:284-300` · key lines: 286, 288, 292, 298

```ts
    const round = async (): Promise<void> => {
      for (const { id } of projects()) {
        if (stopped) return
        try {
          const results = (await parts.results(id)).slice(0, HOME_MAX.results).map(({ id: result, kind, title, at }) => ({ id: result, kind, title, at: Date.parse(at) }))
          if (stopped) return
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

## 6. Какой run показан

Code: `src/main/home/run.ts:31-38` · key lines: 34, 36, 37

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

## 7. Телефон читает ответ более нового worfy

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

## 8. Что сознательно не меняли

- Второй компьютер этот ответ не получает: у него есть каналы каждого Project-а.
- Список Results в окне worfy работает как раньше: его части только вынесены в общую функцию.
- Что телефон уже видел, worfy не хранит: это помнит сам телефон.

## 9. Как проверено

- `test/unit/home-shared.test.ts`, `test/unit/home-read.test.ts`, `test/contract/link-home.test.ts`, `test/contract/home-app.test.ts`, каждый с `--repeats 9` — exit 0.
- Размер на 20 Project-ах: ответ 54 519 байт, patch с одним обычным Project-ом 3 423.
- Сценарий `home` главного потока, 20 Project-ов: p99 2,4 ms, самая долгая остановка 49,8 ms, exit 0.
- 14 mutant-ов, все красные; двое сначала выжили, и для них добавлены test-ы.
- Не проверены: телефон, настоящая сеть, Windows, e2e.

## Проверить себя

1. Агент в чате делает шаг каждую секунду. Через две секунды в том же Project-е появляется вопрос человеку. Когда телефон его увидит?
   - Ответ: при ближайшем чтении, не позже чем через секунду. Вопрос меняет не только движение, поэтому 5 секунд его не держат.
   - Строки: `src/main/home/keeper.ts:110-116`
2. Почему `project` возвращает прежний объект, хотя новый с теми же полями уже построен?
   - Ответ: patch узнаёт неизменившийся Project по самому объекту. Новый объект ушёл бы на телефон целиком.
   - Строки: `src/main/home/keeper.ts:115-115`
3. Последний телефон отключился посреди круга чтения Results. Что останется?
   - Ответ: ничего. Круг смотрит на `stopped` до и после каждого чтения и таймера больше не заводит.
   - Строки: `src/main/home/sources.ts:286-298`
