# Code story — worfy-polish 186: Code story, запущенная с другой машины через Link, падает по таймауту

Kind: pr · Epic: worfy-polish · Ticket: 186 · PR: - · Language: ru

## 1. Что было не так

Окно на Project-е другой машины держало один вызов `stories.make` всю сборку, а вызов через Link ждёт ответа 30 секунд.
Сборка на той машине шла дальше, окно же показывало ошибку и больше за ней не следило.

- Требование: [Что происходит](../issues/186-code-story-с-linked-machine-падает-по-таймауту.md#что-происходит)

## 2. Какой ответ значит «ответ потерян»

Code: `src/renderer/stories/story-build.ts:196-205` · key lines: 200, 202

```ts
  const make = useCallback(
    (target: StoryTarget, options: { rebuild?: boolean } = {}) =>
      begin(async (storyId) => {
        const result = await invoke('stories.make', { storyId, projectId, target, ...(options.rebuild === true ? { rebuild: true } : {}) })
        if (result.ok) return madeAnswer(result.value)
        const lost: Answer = { channel: 'stories.make', result }
        return LINK_LOST_ANSWER.test(result.error) ? afterLostAnswer(storyId, target, options.rebuild === true, lost) : lost
      }, false),
    [afterLostAnswer, begin, projectId],
  )
```

- Что делает: два текста `RemoteCalls` — «did not answer in time» и «is unreachable» — ведут к вопросу о сборке; любая
  другая ошибка показывается, как раньше.
- Почему здесь: Ticket называет этот файл и `make`; таймаут Link правилом проекта не поднимается.
- Без него: через 30 секунд окно показывает ошибку идущей сборки.
- Требование: [Что строить](../issues/186-code-story-с-linked-machine-падает-по-таймауту.md#что-строить)
- Риски и пробелы test-ов: окно узнаёт потерю по тексту. Тексты и шаблон — в одном месте, `src/shared/ipc/linked.ts`; их
  берут `RemoteCalls`, окно и оба test-а. Копии шаблона в `ipc.ts` и `useProjects.ts` остались.

## 3. Что окно показывает вместо ошибки

Code: `src/renderer/stories/story-build.ts:175-192` · key lines: 179, 180, 182, 186, 189

```ts
  const afterLostAnswer = useCallback(
    async (storyId: string, target: StoryTarget, rebuild: boolean, lost: Answer): Promise<Answer | null> => {
      const running = await invoke('stories.running', { projectId, target })
      // The build ended (`stories.made`) while main answered, or this hook let go of it.
      if (current.current?.storyId !== storyId) return null
      if (!running.ok) return lost
      if (running.value !== null) {
        takeUp(running.value)
        return null
      }
      const key = keptKeyOf(target)
      if (rebuild || key === null) return lost
      const saved = await invoke('stories.saved', { projectId, key })
      if (!saved.ok || saved.value === null) return lost
      return madeAnswer({ key, reused: false, outcome: { status: 'story', story: saved.value.story } })
    },
    [projectId, takeUp],
  )
```

- Что делает: идущая сборка берётся на экран; нет её — сохранённая story; иначе прежняя ошибка. Если за время вопроса
  пришёл `stories.made`, его итог остаётся.
- Почему здесь: порядок — из пунктов 1 и 2 «Что строить». Отказ от сохранённой story после rebuild — выбор из «Итога»:
  она может быть той, что заменяли. `reused: false` — чтобы кнопка не на экране дала toast.
- Без него: окно не знает ни об идущей сборке, ни о готовой story.
- Требование: [Что строить](../issues/186-code-story-с-linked-machine-падает-по-таймауту.md#что-строить)
- Риски и пробелы test-ов: у карточки Ticket с `PR: #N` ключа нет, и сохранённая story не ищется. Две настоящие машины не
  проверялись.

## 4. Как окно берёт сборку

Code: `src/renderer/stories/story-build.ts:163-169` · key lines: 165, 166

```ts
  const takeUp = useCallback(
    ({ storyId, lines }: { storyId: string; lines: string[] }): void => {
      hold(storyId, false)
      setRun((now) => ({ kind: 'running', storyId, lines: lines.slice(-SHOWN_LINES), stopping: now.kind === 'running' && now.stopping }))
    },
    [hold],
  )
```

- Что делает: держит `storyId`, который назвал main (у присоединившегося нажатия он чужой), показывает последние строки и
  оставляет нажатый Stop нажатым. Общая часть с `follow`.
- Почему здесь: Ticket называет `follow` и `begin`; сам `follow` не подходит — он не берёт сборку, пока нажатие держит свою.
- Без него: конец сборки другого окна (`stories.made` с её `storyId`) не закончил бы полосу.
- Требование: [Что строить](../issues/186-code-story-с-linked-machine-падает-по-таймауту.md#что-строить)
- Риски и пробелы test-ов: Stop, чей собственный вызов потерял Link, остаётся нажатым до конца сборки; test-а на это нет.

## 5. Что сознательно не меняли

Таймаут Link не тронут; в `src/main/link/remote-calls.ts` только откуда берутся тексты. `stories.build` не тронут: его не вызывает ни одна кнопка, и main не находит
такие сборки. События `stories.*` через Link доходят — правка не нужна, добавлен contract test.

- Требование: [Что строить](../issues/186-code-story-с-linked-machine-падает-по-таймауту.md#что-строить)

## 6. Как проверено

`node scripts/vitest-electron.mjs test/unit/story-build-button.test.tsx` — до правки exit 1 (8 failed), после exit 0; 56
файлов unit и contract test-ов stories и link — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0; 18 мутантов красные.

- Требование: [Готово, когда](../issues/186-code-story-с-linked-machine-падает-по-таймауту.md#готово-когда)

## Проверить себя

1. Почему после Rebuild story окно не открывает сохранённую story, когда сборки на той машине нет?

   - Ответ: Сохранённая story может быть той самой, которую заменяли: её показ выдал бы несостоявшуюся сборку за готовую.
   - Строки: `src/renderer/stories/story-build.ts:186`

2. Что случится, если `stories.made` придёт раньше ответа на `stories.running`?

   - Ответ: Итог уже показан, hook сборку больше не держит, и ответ отбрасывается.
   - Строки: `src/renderer/stories/story-build.ts:179`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Head fa358d9bf = the reviewed head f0276cdea with main merged into it (no conflict; the patch-id of the diff against main is the same). Main was red on Windows until worfy-polish 200 (#2544), and the red windows 2/3 of the former heads is that defect; no test was rerun. The verdict of the reviewed head:
>
> Head f0276cdea. Round 1 (6fb80446c): the code right by both lenses, REJECTED for a test gap: no test that a build taken over on mount is not stopped by unmount. Round 2 (narrow, the delta only): both VERIFIED; 9 mutants red, 61 tests of the three files green.
>
> Changed in the rework: the taken build (its own and another Session's) is tested; the late answer of `stories.running` does not push out a new press; the two Link texts live in src/shared/ipc/linked.ts, used by main, the window and the tests; a machine name with a space.
>
> Noted (low, no ticket): older copies of those texts in src/renderer/ipc.ts and useProjects.ts; `keptKeyOf` repeats `storyKeyOf` of main without a test that they agree. The PR text of round 1 («src/main/link/ are unchanged») is out of date: remote-calls.ts takes the texts from shared.
> Not verified: two real machines.
>
> Review depth: medium — the ticket's line
> Review tokens: 342325 of round 2 as reported (cumulative)
