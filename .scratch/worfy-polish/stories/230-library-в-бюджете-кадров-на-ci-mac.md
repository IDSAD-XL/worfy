# Code story — worfy-polish 230: Library в бюджете кадров на CI Mac: вернуть часть `library` в проверку

Kind: pr · Epic: worfy-polish · Ticket: 230 · PR: - · Language: ru

## 1. Что было не так

Часть `library` в `test/e2e/frame-budget.spec.ts` с 2026-12-06 только печатала свои числа: на CI Mac её первые ~1,5 s
давали кадры 400–700 ms без script-а и при низком CPU. В эти 1,5 s в Library сразу ставилось около 44 картинок: плитка
ставила `<img>` или `<video>` в тот же момент, когда наблюдатель называл её близкой к виду, а при открытии он называет
близкими все плитки вида сразу.

- Требование: [Что происходит](../issues/230-library-в-бюджете-кадров-на-ci-mac.md#что-происходит)

## 2. Очередь: четыре картинки за кадр, клип — в idle time

Code: `src/renderer/results/Library.tsx:115-134` · key lines: 117, 122, 124, 129, 131

```tsx
  const nextFrame = (): void => {
    if (frame !== undefined) return
    if (waitingFor('picture') || (idle === undefined && waitingFor('clip'))) frame = requestAnimationFrame(onFrame)
  }
  function onFrame(): void {
    frame = undefined
    const pictures = nearest('picture')
    for (const element of pictures.slice(0, MOUNT_PER_FRAME)) letIn(element)
    if (pictures.length > MOUNT_PER_FRAME) nextFrame()
    else if (idle === undefined && waitingFor('clip')) idle = whenIdle(onIdle)
  }
  function onIdle(): void {
    idle = undefined
    // A picture that came near meanwhile goes first; a clip waits for the frame after it.
    if (!waitingFor('picture')) {
      const clip = nearest('clip')[0]
      if (clip !== undefined) letIn(clip)
    }
    nextFrame()
  }
```

- Что делает: каждый кадр анимации пускает `MOUNT_PER_FRAME` (4) ждущих картинок, ближайших к виду списка
  (`nearest` сортирует по `distanceFromView`). Когда картинок не осталось, а ждут клипы, следующий шаг — idle callback
  (`whenIdle`, не позже `CLIP_IDLE_DEADLINE_MS` = 500 ms): он пускает один клип, и только если ни одна картинка не
  ждёт. После него снова кадр. Картинка, пришедшая, пока клип ждёт idle time, получает кадр сразу (review раунда 1).
- Почему здесь: ticket называет `Library.tsx` (`useNear`, `KEEP_MARGIN`) в разделе файлов; оба наблюдателя списка уже
  живут в `watchNearIn`. Бриф предлагает «плитки в виде первыми, остальные в следующих кадрах или в idle time».
- Без него: все близкие плитки ставят картинки в одном кадре — около 44 декодирований и загрузок на GPU (источник (a)
  брифа) и запуск media pipeline клипов вместе с ними (источник (b)).
- Требование: [Что строить, пункт 1](../issues/230-library-в-бюджете-кадров-на-ci-mac.md#что-строить)
- Риски и пробелы test-ов: unit test-ы гоняют кадры и idle time руками; что 4 за кадр уберёт кадры 400–700 ms на CI
  Mac, покажет только macos-e2e. Почему именно 4 — не записано, это выбор реализации.

## 3. Кто встаёт в очередь

Code: `src/renderer/results/Library.tsx:135-145` · key lines: 138, 139, 140

```tsx
  const load = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!listeners.has(entry.target) || shown.has(entry.target)) continue
        if (entry.isIntersecting) waiting.add(entry.target)
        else waiting.delete(entry.target)
      }
      nextFrame()
    },
    { root, rootMargin: LOAD_MARGIN },
  )
```

- Что делает: плитка в 200 px от вида встаёт в очередь, а ушедшая из них до своей очереди — выходит. Плитка, чья
  картинка ещё стоит (`shown`: пущена и не дальше 1500 px), очереди не занимает.
- Почему здесь: это наблюдатель `LOAD_MARGIN`, который раньше сразу ставил картинку.
- Без него: при быстрой прокрутке очередь копила бы плитки, уже далёкие от вида, а при прокрутке назад занимала бы
  кадры картинками, которые и так стоят.
- Требование: [Что строить, пункт 1](../issues/230-library-в-бюджете-кадров-на-ci-mac.md#что-строить)
- Риски и пробелы test-ов: наблюдатель в unit test-ах — подделка; порядок вызовов настоящего Chromium не проверен.

## 4. Клип — в своей очереди

Code: `src/renderer/results/Library.tsx:272-276` · key lines: 275

```tsx
  const { result, more } = tile
  // A clip with its file shows the first frame in a <video>, which waits for idle time; a clip without one shows a
  // drawn tile or a placeholder, as a picture does.
  const near = useNear(ref, result.kind === 'clip' && result.image.status === 'evidence' ? 'clip' : 'picture')
  const nameId = useId()
```

- Что делает: плитка клипа с файлом ждёт idle time; клип без файла рисует плитку без `<video>` и идёт с картинками.
- Почему здесь: ADR-0120 (пункт 2) и `docs/features/sessions.md`: у клипа первый кадр со знаком ▶. Первый кадр даёт
  только `<video>`, поэтому `preload="none"` и рисованная плитка до наведения, которые предлагал бриф, не сделаны.
- Без него: `<video>` клипов запускались бы вместе с картинками, в тех же кадрах.
- Требование: [Что строить, пункт 1](../issues/230-library-в-бюджете-кадров-на-ci-mac.md#что-строить)
- Риски и пробелы test-ов: клип в e2e появляется позже картинок; сколько длится запуск его pipeline на CI Mac — не
  измерено.

## 5. Строка счёта; часть `library` пока только отчёт

Code: `test/e2e/frame-budget.spec.ts:526-532` · key lines: 528, 532

```ts
    // How many pictures and clips mount as Library opens (worfy-polish ticket 230; frame-budget.ts, mountLine): counted
    // in the window, through its DevTools session, from just before the measure. Not a check.
    await cdp.inWindow<void>(callIn(startMountsInWindow, LIBRARY_LIST))
    await measurePart('library', async () => {
      wheeled = await wheelToEnds(cdp.send, LIBRARY_LIST, { stepPx: WHEEL_STEP_PX, everyMs: WHEEL_EVERY_MS, maxSteps: LIBRARY_MAX_STEPS })
    })
    console.info(mountLine('library', await cdp.inWindow<MountsTaken>(callIn(stopMountsInWindow))))
```

- Что делает: перед замером окно начинает считать `<img>` и `<video>`, добавленные в список (`MutationObserver`), после
  замера печатается, сколько пришло за первые 1,5 s и за всю часть. На CI run 47720724299 это 8–16 картинок и 1 клип.
  `library` остаётся в `REPORT_ONLY_PARTS` (раунд 3): её p99 упал с ~110 до ~36 ms, а оставшиеся одиночные кадры
  233–333 ms без script-а — остановки runner-а CI Mac того же вида, что кадр 466 ms части `canvas`; их ждёт ticket 214.
- Почему здесь: ticket требовал убрать `library` из `REPORT_ONLY_PARTS`; решение Orchestrator-а в раунде 3 оставило её
  отчётом по решению владельца 2026-12-06 (а). Бриф просит одну строку счёта, без проверки.
- Без него: лог не говорил бы, сколько картинок ставится при открытии Library.
- Требование: [Что строить, пункт 2](../issues/230-library-в-бюджете-кадров-на-ci-mac.md#что-строить)
- Риски и пробелы test-ов: функции окна не проверены unit test-ом, только `mountLine`; ошибка в них проявится в CI.

## 6. Что сознательно не меняли

- `src/main/images/*` и ширину копии `?width=`: эту папку меняет PR #2758 (ticket 228).
- `decoding="async"` и `loading="lazy"` картинки плитки: стоят с ticket-а 225.
- Бюджет кадров, ожидания и timeout-ы `test/e2e/frame-budget.spec.ts`; все прежние строки диагностики.

## 7. Как проверено

- `node scripts/vitest-electron.mjs` по test-файлам затронутых модулей (library-view, project-panel-results,
  frame-budget, library, results, test-timeout-scale, results-list) — exit 0, 201 test.
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.
- Mutant-ы, все красные: картинка сразу, как раньше; без сортировки по расстоянию; клип в очереди картинок; без
  следующего кадра для остальных; закрытие без отмены кадра; стоящая картинка занимает очередь; раунд 2 — кадр не
  просится, пока клип ждёт idle; idle без timeout; закрытие без отмены idle callback.
- Раунд 3: frame-budget (unit), library-view, test-timeout-scale — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0.
- e2e локально не запускался: доказательство — macos-e2e на head PR.

## Проверить себя

1. Почему плитка клипа не ставит `<video>` в том же кадре, что и картинки, даже когда картинок меньше четырёх?
   Ответ: `onFrame` пускает только картинки; клип пускает `onIdle`, и только если ни одна картинка не ждёт.
   Строки: `src/renderer/results/Library.tsx:119-134`
2. Что будет с плиткой, которая ушла из 200 px вида до своей очереди?
   Ответ: она выходит из очереди и картинку не ставит; вернувшись, встаёт снова.
   Строки: `src/renderer/results/Library.tsx:138-140`
3. Почему рисованная плитка вместо первого кадра клипа не сделана?
   Ответ: ADR-0120 требует первый кадр со знаком ▶, а его даёт только `<video>`; постера клипа нет.
   Строки: `src/renderer/results/Library.tsx:273-275`

## 8. Что нашёл review и что осталось

> VERIFIED: narrow round 3 of PR #2759 (worfy-polish/230), head cacde3b8e. The orchestrator decided to ship the Library gains and keep the frame-budget part `library` report-only.
>
> Why: the CI run of round 2 (run 47720724299, macos-e2e) showed the part's p99 down from ~84–112 ms to 35.5/37.5 ms. Single frames of 207–333 ms remained: no script, render 1–14 ms, CPU 19–27 %. In the same try, part `canvas` (judged on main) had a 466 ms frame of the same kind. These are single stalls of the CI Mac runner, tracked by ticket 214, and Library code cannot remove them.
>
> Delta 9e0c2a55b..cacde3b8e (src/test):
> - test/e2e/frame-budget.ts: REPORT_ONLY_PARTS = {library} again; the comment cites the owner's decision of 2026-12-06 (variant a) and ticket 214.
> - frame-budget.spec.ts: comment and the «report-only, not judged (worfy-polish ticket 214)» line only.
> - test/unit/frame-budget.test.ts: checks that the judged set is canvas, session-view and ticket, and that an empty report-only set judges library too.
> - Library.tsx is unchanged since round 2 (verdict 2759-r2): the mount queue with in-view pictures first, and clips in idle time with a 500 ms deadline.
> - Ticket 230 item 1 (library judged again) stays unticked, moved to wait for ticket 214. No budget, expectation or timeout changed.
> - Commands (implementer): frame-budget (unit), library-view and test-timeout-scale by name, EXIT=0 (109); pnpm typecheck, EXIT=0; pnpm lint, EXIT=0 (after replacing a Cyrillic «(а)» in a comment); story-check, EXIT=0; evidence-check --changed, EXIT=0.
>
> Review depth: medium — round 1 full, rounds 2–3 narrow (orchestrator, delta read)
> Review tokens: not measured
