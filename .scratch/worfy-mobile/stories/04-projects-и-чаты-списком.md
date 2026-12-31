# Code story — worfy-mobile 04: Projects и чаты списком

Kind: pr · Epic: worfy-mobile · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Телефон связывался с компьютерами, но показывал только их состояние. Что ждёт человека, что идёт и как остановить Autopilot, видно было лишь в окне worfy. Без связи страница была пустой.

- Требование: [Готово, когда](../issues/04-projects-и-чаты-списком.md#готово-когда)

## 2. Ответ и изменения собираются по версиям

Code: `mobile/src/data/home.ts:224-243` · key lines: 226, 228, 231, 233

```ts
  function take(id: string, name: string, reading: Reading, event: Pushed): void {
    // What was held may have shown that the list has to be asked for whole: then the rest waits for that.
    if (reading.held !== null) return void reading.held.push(event)
    const { version } = reading
    if (version !== null && event.version <= version) return
    if ('patch' in event) {
      const before = homes.get(id)?.projects ?? null
      const next = event.since === version && before !== null ? patchedHome({ projects: before }, event.patch) : null
      if (next === null) {
        reading.held = []
        return void call(id, name, reading)
      }
      reading.version = event.version
      return set(id, { projects: next.projects, fresh: true, problem: '' })
    }
    reading.version = event.version
    if (event.result.ok) set(id, { projects: event.result.value.projects, fresh: true, problem: '' })
    // The computer goes on trying, and tells once it has a list.
    else set(id, { fresh: false, problem: `${name} could not read its Projects: ${event.result.error}` })
  }
```

- Что делает: принимает ответ `home.watch` и изменения после него. Старая версия отбрасывается. Изменение применяется, только если оно сделано к тому ответу, который есть у телефона. Иначе список спрашивают целиком, а всё, что придёт за это время, ждёт в `held`.
- Почему здесь: Ticket требует верный список, когда patch пришёл не по порядку. ADR-0135 (Amendment 2026-12-31): одна подписка на компьютер, изменение к другому ответу не угадывается.
- Без него: событие, обогнавшее ответ, стёрлось бы старым ответом, и телефон показывал бы Project не в том состоянии до следующего изменения.
- Требование: [Готово, когда](../issues/04-projects-и-чаты-списком.md#готово-когда)
- Риски и пробелы test-ов: порядок событий переставляет test в Node, с настоящим `LinkService` он не ломается сам. Если компьютер шлёт изменения к чужому ответу постоянно, телефон каждый раз читает список целиком.

## 3. Когда список стирается

Code: `mobile/src/data/home.ts:151-175` · key lines: 154, 155, 162, 167

```ts
  function look(): void {
    const links = computers.get()
    // Without the Keychain nobody knows who is linked; an app that is back asks the person first.
    if (!links.loaded || links.error !== '' || links.found) return
    if (loaded) for (const id of homes.keys()) if (!links.computers.some((view) => view.id === id)) erase(id)
    for (const id of readings.keys()) if (!links.computers.some((view) => view.id === id)) end(id)
    for (const view of links.computers) follow(view)
  }

  function follow({ id, state, access, epoch, name, lastSeen }: ComputerView): void {
    // The computer shows this phone nothing any more, so neither does the phone.
    if (access === 'off') return erase(id)
    const reading = readings.get(id)
    if (reading !== undefined && reading.epoch !== epoch) end(id)
    if (state !== 'on') {
      // The phone may have slept since it last heard the computer.
      if (homes.get(id)?.fresh === true) set(id, { fresh: false, at: lastSeen ?? Date.now() })
      return
    }
    // It has said nothing of the access yet.
    if (access === null) return
    if (!readings.has(id)) ask(id, epoch, name)
    // Gone on with after a short drop: the subscription at the computer stayed, and no event is lost.
    else if (reading !== undefined && reading.held === null && reading.version !== null && homes.get(id)?.fresh === false && homes.get(id)?.problem === '') set(id, { fresh: true })
  }
```

- Что делает: решает по состоянию связей, кого спрашивать, кого ждать и чей список убрать. Обрыв список оставляет, но помечает старым и запоминает, когда компьютер был слышен в последний раз. Forget, Remove на компьютере и доступ Off убирают его из памяти и из файла сразу. Пока Keychain не прочитан, ничего не стирается.
- Почему здесь: ADR-0135 (Amendment 2026-12-31) называет эти три случая.
- Без него: телефон, у которого забрали доступ, продолжал бы показывать имена Project-ов и тексты того, что ждёт.
- Требование: [Сборка A](../issues/04-projects-и-чаты-списком.md#сборка-a)
- Риски и пробелы test-ов: телефон, который после Remove больше ни разу не подключился, о нём не знает и список хранит. Защищает блокировка телефона: файл шифрует iOS.

## 4. Порядок строк не прыгает

Code: `mobile/src/data/projects.ts:152-157` · key lines: 156, 157

```ts
  const found = placed.filter(({ computer, project }) => has(project.name) || has(computer.name)).map(({ row }) => row)
  const isQuiet = ({ tone }: ProjectRow): boolean => tone === 'quiet'
  const waits = ({ tone }: ProjectRow): boolean => tone === 'waits'
  return {
    active: [...found.filter(waits), ...found.filter((row) => !waits(row) && !isQuiet(row))],
    quiet: found.filter(isQuiet).sort(later),
```

- Что делает: ставит первыми Project-ы, где что-то ждёт, потом те, что работают или остановились. Внутри группы порядок как в списке worfy. Тихие стоят по времени последнего движения.
- Почему здесь: комментарий над функцией: строка, которая двигалась бы с каждым шагом агента, уходила бы из-под пальца. В прототипе порядок по времени, это записанное отличие.
- Без него: пока агенты работают, строки менялись бы местами каждую секунду, и человек нажимал бы не на тот Project.
- Требование: [Что получает человек](../issues/04-projects-и-чаты-списком.md#что-получает-человек)
- Риски и пробелы test-ов: Project, в котором что-то начало ждать, всё же поднимается: это и есть новость. Порядок держит `mobile/test/projects.test.ts`.

## 5. Слова полосы Autopilot

Code: `src/shared/home/words.ts:61-73` · key lines: 64, 65, 70

```ts
export function runWords(run: Run, when: (at: number) => string): { title: string; note: string } {
  const place = run.wave !== null && run.waves !== null ? `Wave ${run.wave} of ${run.waves}` : ready(run)
  const over = run.epic === null ? '' : ` \u201c${run.epic}\u201d`
  if (run.cutOff) return { title: 'Autopilot was cut off by a restart', note: ready(run) }
  if (run.status === 'stopped') return { title: run.stoppedByYou ? 'You stopped Autopilot' : 'Autopilot stopped', note: ready(run) }
  if (run.stopping) return { title: 'Autopilot stops', note: 'When the Tickets in work are ready' }
  if (run.status === 'waiting') {
    const goesOn = run.resumesAt === null ? '' : `goes on at ${when(run.resumesAt)}`
    const words = sentence([WAITS_WORDS[run.waitingFor ?? ''] ?? '', goesOn])
    return { title: 'Autopilot waits', note: words === '' ? place : `${words[0]!.toUpperCase()}${words.slice(1)}` }
  }
  return { title: `Autopilot runs${over}`, note: sentence([place, run.endsBy === null ? '' : `by about ${when(run.endsBy)}`]) }
}
```

- Что делает: переводит состояние запуска в две строки. Причина ожидания, которой приложение не знает, слов не получает: остаётся место в Epic-е.
- Почему здесь: Ticket требует, чтобы каждое слово состояния шло из общей функции. Файл лежит рядом с `state.ts`, из которого берёт состояния и окно.
- Без него: страницы телефона сочиняли бы слова сами, и одно состояние называлось бы по-разному.
- Требование: [Готово, когда](../issues/04-projects-и-чаты-списком.md#готово-когда)
- Риски и пробелы test-ов: окно пользуется своими, более короткими словами, поэтому сами строки у окна и телефона разные. На каждую строку есть случай в `test/unit/home-words.test.ts`.

## 6. Нажатие ждёт компьютер

Code: `mobile/src/data/autopilot.ts:153-174` · key lines: 156, 162, 166, 168

```ts
    async press(computer: string, name: string, project: string, act: Act): Promise<void> {
      const key = keyOf(computer, project)
      const before = runOf(computer, project)
      if (doing.get(key)?.act != null || (act === 'start' && (before?.epic ?? null) === null)) return
      doing.set(key, { act, problem: '' })
      tell()
      let problem: string
      let holds = (run: Run | null): boolean => same(run, before)
      try {
        const answer = act === 'start' ? await transport.call(computer, { ...autopilotStart, output: started }, { projectId: project, epic: before!.epic! }) : await transport.call(computer, CHANNELS[act], { projectId: project })
        problem = answerWords(act, answer)
        // A run that did not start may still have another reason in the list a moment later.
        if (problem !== '') holds = (run) => run?.status === 'stopped'
        else await shown(computer, project, before)
      } catch (error) {
        problem = errorWords(error, name)
      }
      holding.set(key, holds)
      if (problem === '' || !holds(runOf(computer, project))) doing.delete(key)
      else doing.set(key, { act: null, problem })
      tell()
    },
```

- Что делает: шлёт вызов по тому же каналу, что и окно, и держит кнопку занятой, пока компьютер не ответил и новый список не показал запуск другим. Отказ «runs elsewhere» и обрыв связи становятся словами под полосой. Второе нажатие, пока первое не закончено, не уходит.
- Почему здесь: ADR-0135 (Amendment 2026-12-31): кнопка не меняет состояние на телефоне, запись без ответа не повторяется.
- Без него: телефон показал бы «остановлено» раньше, чем это случилось, или послал бы Stop дважды.
- Требование: [Готово, когда](../issues/04-projects-и-чаты-списком.md#готово-когда)
- Риски и пробелы test-ов: если запуск уже был таким, как хотели, список не меняется, и кнопка освобождается через 5 секунд. «Start again» запускает Epic прошлого запуска с режимом по умолчанию: другой режим выбирают в окне.

## 7. С доступом Read only кнопок нет

Code: `mobile/src/screens/project.tsx:125-129` · key lines: 129

```tsx
function Strip({ place, view, old, run, navigation }: { place: Place; view: ComputerView; old: boolean; run: NonNullable<HomeProjectShown['run']>; navigation: Navigation }) {
  const { act: pressed, problem } = useDoing(place)
  const theme = useTheme()
  const { title, note } = runWords(run, timeOf)
  const acts = view.access === 'all' ? actsOf(run) : []
```

- Что делает: даёт кнопки только телефону с полным доступом. Пока компьютер не сказал, какой доступ, кнопок тоже нет. По старому списку (`old`) кнопки видны, но не нажимаются: запуск там уже может быть другим.
- Почему здесь: Ticket называет это правило прямо. Сам запрет держит компьютер: `access` каналов проверяет `src/main/link/`, телефон только не предлагает лишнего.
- Без него: человек нажимал бы Stop и получал отказ.
- Требование: [Готово, когда](../issues/04-projects-и-чаты-списком.md#готово-когда)
- Риски и пробелы test-ов: проверяет UI test в Simulator, `npm test` приложения React не запускает.

## 8. Что сознательно не меняли

Окно worfy не тронуто: слова у него свои. Нового канала нет, поэтому `test/unit/link-access.test.ts` не изменился. Overview, Assistant и Results на телефоне пока не показаны: пустых вкладок нет. Страницы «чат» и «пункт, который ждёт» показывают то, что известно из списка, и говорят открыть остальное на компьютере: их заполняют Ticket-ы 05 и 06.

## 9. Как проверено

Test-ы в Node ведут список против настоящего `LinkService`: два компьютера, обрыв и возврат, изменения не по порядку, файл, доступ Off, Forget. В Simulator нажаты все кнопки Autopilot на придуманных компьютерах, а настоящий `LinkService` отдал Project, который приложение потом показало из своего файла. Снимки сделаны в светлой и тёмной теме и с крупным текстом. Прокрутка 20 Project-ов и 200 чатов измерена, числа в «Итоге» Ticket-а. Не проверено: настоящий iPhone.

- Требование: [Готово, когда](../issues/04-projects-и-чаты-списком.md#готово-когда)

## Проверить себя

1. Телефон получил изменение с `since: 7`, а у него версия 6. Что он сделает и почему не применит его?
   - Ответ: спросит список целиком. Изменения между 6 и 7 он не видел, и результат был бы догадкой. Всё, что придёт до ответа, ждёт и проходит после него.
   - Строки: `mobile/src/data/home.ts:224-243`
2. Связь оборвалась после нажатия Stop. Что видит человек и повторит ли телефон вызов?
   - Ответ: телефон не повторяет. Под полосой стоит, что компьютер не сказал, выполнено ли это. Слова исчезают, когда список покажет запуск другим.
   - Строки: `mobile/src/data/autopilot.ts:153-174`
3. Когда последний список компьютера пропадает с телефона, а когда остаётся?
   - Ответ: остаётся при любом обрыве связи. Пропадает после Forget, Remove и доступа Off, как только телефон об этом узнал.
   - Строки: `mobile/src/data/home.ts:151-175`
