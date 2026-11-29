# Code story — worfy-harness-guarantees 10: Отказы guard в Journal и Run history; кнопка владельца

Kind: pr · Epic: worfy-harness-guarantees · Ticket: 10 · PR: - · Language: ru

## 1. Что было не так

Отказ guard-а видел только агент: Journal Run-а и Run history о нём молчали. PR, который дописывает путь проверки в
trail Ticket-а, `land` сливал сразу и только называл его в своей строке; PR без Ticket-а, который меняет путь
проверки, ждал владельца, но кнопки для владельца не было.

- Требование: [Что происходит](../issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md#что-происходит)

## 2. `land` ждёт отметки владельца

Code: `harness/bin/land:954-972` · key lines: 956, 959, 960, 968

```js
function verified(st, pr, head, view, marks) {
    const { touched, trail: t, outside, added } = verificationOf(st, pr, head, view)
    const owner = !!(marks && marks[OWNER_MARK] && marks[OWNER_MARK].state === "success")
    const notes = []
    if (touched.length) {
        if (!t.ticket && !owner) throw new Wait(`verification paths, and the PR has no ticket (${t.reason}): ${touched.join(", ")} — the owner decides`)
        if (!t.ticket) notes.push(`${touched.join(", ")} (no ticket, the owner's mark)`)
        else {
            const name = `${t.ticket.epic} ${t.ticket.nn}`
            if (!t.trail) throw new Wait(`verification paths outside the trail of ${name} (${t.reason}): ${touched.join(", ")}`)
            if (outside.length) throw new Wait(`verification paths outside the trail of ${name}: ${outside.join(", ")}`)
            notes.push(`${touched.join(", ")} (trail of ${name})`)
        }
    }
    if (added.length && !owner) throw new Wait(`the owner's mark: verification paths added to the trail of ${added.map((e) => e.ticket || e.file).join(", ")}`)
    for (const e of added) notes.push(`added to the trail of ${e.file}: ${e.paths.join(", ")}`)
    if (notes.length) log(`#${pr.number}: verification paths: ${notes.join("; ")}`)
    return notes.length ? `verification paths: ${notes.join("; ")}` : null
}
```

- Что делает: отметка — commit status `owner` success среди статусов head-а (`marks` читает `ready()` на том же
  head). Без неё PR, который дописывает путь проверки в trail, ждёт с причиной `the owner's mark: …`; с ней проходит.
  PR без Ticket-а с отметкой проходит с заметкой `(no ticket, the owner's mark)`. Путь вне trail-а своего Ticket-а
  ждёт и с отметкой.
- Почему здесь: Ticket называет `ready()` и `statuses` в `harness/bin/land` и текст причины ожидания.
- Без него: такой PR сливался без решения владельца (новый test на старом `land` — 10 падений).
- Требование: [Готово, когда, п. 4](../issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md#готово-когда)
- Риски и пробелы test-ов: отметка на другом commit-е и `pending` — случаи `land-verification.test.sh`; что `land`
  сам ничего не пишет на GitHub — проверка файла `posted` в том же test-е.

## 3. Какая запись trail-а требует отметки

Code: `harness/bin/land:880-900` · key lines: 888, 894, 900

```js
function trailExtensions(st, profile, list, paths, base, head, root) {
    const tickets = ticketsRoot(st)
    const heading = field(profile, "tickets", "trail_section")
    if (!tickets || typeof heading !== "string") return []
    const at = (sha, file) => {
        const r = run([GIT, []], ["show", `${sha}:${file}`], st.repo)
        return r.code === 0 ? trailPaths(r.out, heading) || [] : []
    }
    const covers = (entry) =>
        !isLiteralPath(entry) || isVerificationPath(entry, list, { root }) || isVerificationParent(entry, list, { root })
    const out = []
    for (const file of paths) {
        if (!file.startsWith(`${tickets}/`) || !/\.md$/i.test(file)) continue
        const before = at(base, file)
        const added = at(head, file).filter((g) => !before.includes(g) && covers(g))
        if (added.length) out.push({ file, ticket: ticketOfFile(field(profile, "tickets", "path"), file), paths: added })
    }
    return out
}
// Whether a trail entry, as trailPaths writes it, is a plain path: no glob character (a folder `x/` comes as `x/**`).
const isLiteralPath = (entry) => !/[*?[{]/.test(entry)
```

- Что делает: правило fail-closed. Запись-папка, glob или фигурные скобки требует отметки всегда (`trailPaths` читает
  `src/` как `src/**`); glob-ы друг с другом не сравниваются. Простой путь (без `*`, `?`, `[`, `{`) требует отметки,
  если это путь проверки (`isVerificationPath`, та же проверка, что у guard-а) или папка над ним
  (`isVerificationParent`: `.claude`, `.github`, `.github/workflows`): иначе следующий PR, чей trail её называет,
  сделает её ссылкой или submodule и сольётся.
- Почему здесь: решение владельца 2026-11-29 после review round 3: сравнение glob-ов (раунды 1–3) каждый раз
  пропускало новую форму (`.github/`, скобки, `**` на краю части скобок), и PR сливался без отметки.
- Без него: широкая запись trail-а открывала путь проверки без решения владельца.
- Требование: [Готово, когда, п. 4](../issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md#готово-когда)
- Риски и пробелы test-ов: правило шире нужного — `src/` или `docs/**` тоже ждут щелчка владельца. Случаи `.github/`,
  `.github/*/ci.yml`, `**/*.yml`, `{src,.github/workflows}/ci.yml`, `{.github/**,src}`, `.github{**,}`, `{**,x}.yml`,
  `src/`, `.github/actions/setup/action.yml` ждут, `docs/x.md` и `src/a.ts` сливаются — в `land-verification.test.sh`; на
  `land` раунда 3 `.github{**,}`, `{**,x}.yml` и `src/` красные. Записи `.claude`, `.github`, `.github/workflows` ждут,
  и следующий PR, который делает `.claude` ссылкой или `.github` submodule, не сливается — на `land` раунда 4 красные.

## 4. Запись отметки — только по щелчку и один раз

Code: `src/main/github/owner-mark.ts:133-148` · key lines: 134, 135, 136, 137, 139

```ts
      if (look.error !== null) return refused(`The PR could not be read, nothing is written: ${look.error}`, look)
      if (typeof look.unknown === 'string') return refused(`Not known yet, nothing is written: ${look.unknown}`, look)
      if (!look.needed) return refused('The PR needs no owner mark now: it is closed, or it changes no verification path that needs one', look)
      if (look.head !== head) return refused(`The PR moved to ${short(look.head ?? '')} since the view showed ${short(head)}: look at the new head first`, look)
      if (look.allowed) return { outcome: 'already', reason: null, look }
      try {
        await this.options.run(['api', '--method', 'POST', `repos/${repo}/statuses/${head}`, '-f', 'state=success', '-f', `context=${OWNER_CONTEXT}`, '-f', `description=${OWNER_DESCRIPTION}`], root, env)
      } catch (error) {
        const reason = firstLine(messageOf(error))
        this.health.failed(root, reason)
        return { outcome: 'failed', reason: `GitHub did not take the mark: ${reason}`, look }
      }
      this.health.answered(root)
      return { outcome: 'allowed', reason: null, look: { ...look, allowed: true } }
    } finally {
      this.inFlight.delete(key)
```

- Что делает: перед записью заново читает `land --verification`; отказывает, если ответ не известен, PR больше не
  нуждается в отметке или head сдвинулся с того, что видел владелец; при `owner` success отвечает `already`; иначе
  один POST статуса `owner` на этот head. Ошибку GitHub возвращает с причиной и не повторяет.
- Почему здесь: Ticket называет новый модуль в `src/main/github/` по образцу `pr-reply-send.ts` (ADR-0105) и
  `pr-review-submit.ts` (ADR-0112): ничего не пишется без щелчка.
- Без него: отметка могла бы лечь на head, которого владелец не видел, или дважды.
- Требование: [Готово, когда, п. 3](../issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md#готово-когда)
- Риски и пробелы test-ов: `test/unit/owner-mark.test.ts` идёт на stub gh и stub `land`; настоящий POST на GitHub
  не проверялся. Гонка двух щелчков — множество `inFlight`, test «a second click while the first runs».

## 5. `land --verification` ничего не fetch-ит

Code: `harness/bin/land:1649-1660` · key lines: 1649, 1651, 1656

```js
        const set = oneSetup(args.dir, args.n, false, false)
        const none = { owner: null, needsOwner: false, added: [], noTicket: null, unknown: null }
        if (set.noProfile) return say(0, { head: null, state: null, ...none })
        if (!set.st) return say(2, { error: set.line.replace(/^unverified: /, "") })
        const { st, view: v } = set
        const head = v.headRefOid
        if (v.state !== "OPEN") return say(0, { head, state: v.state, ...none })
        if (!haveCommit(st, head, n)) return say(0, { head, state: v.state, ...none, unknown: `the head ${short(head)} is not in this checkout yet` })
        const { touched, trail, added } = verificationOf(st, { number: n }, head, v)
        const noTicket = touched.length && trail && !trail.ticket ? { reason: trail.reason, paths: touched } : null
        const owner = statuses(st, head)[OWNER_MARK]
        return say(0, { head, state: v.state, owner: owner ? owner.state : null, needsOwner: added.length > 0 || noTicket !== null, added, noTicket, unknown: null })
```

- Что делает: режим вида PR не делает `git fetch` — ни base branch, ни head, ни `refs/pull`; base branch читается
  там, где её оставил периодический fetch открытого Project-а. Head не в checkout — ответ `unknown` («not known
  yet»), папка без Profile-а — `needsOwner: false`.
- Почему здесь: ADR-0107 разрешает приложению только `git fetch --prune origin <main>` с ограничениями; review
  round 1 нашёл fetch на каждом открытии вида PR.
- Без него: каждое открытие вида PR писало бы в checkout Project-а объекты, ref-ы и FETCH_HEAD.
- Требование: [Что строить](../issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md#что-строить)
- Риски и пробелы test-ов: чужой PR, чей head не попал в checkout, остаётся «not known yet», и кнопки нет. Test
  сверяет ref-ы, объект head-а и FETCH_HEAD до и после; mutant-ы (fetch head-а, fetch base, ответ без Profile-а)
  красные.

## 6. Кнопка в виде PR

Code: `src/renderer/pr-inbox/VerificationChange.tsx:69-80` · key lines: 73, 76, 77

```tsx
  const allow = (): void => {
    if (running) return
    setRunning(true)
    setAnswer({ ...answer, note: null })
    void invoke('prInbox.allowVerification', { projectId, repo, number, head: shown })
      .then((result) => {
        if (!result.ok) return setAnswer({ ...answer, note: failureReason('prInbox.allowVerification', result.error) })
        const said = result.value.outcome === 'refused' || result.value.outcome === 'failed' ? result.value.reason : null
        setAnswer({ ...answer, look: result.value.look, note: said })
      })
      .finally(() => setRunning(false))
  }
```

- Что делает: щелчок отправляет `prInbox.allowVerification` с head-ом, который показал вид; ответ main меняет
  строку (отметка стоит) или пишет причину отказа рядом с кнопкой. Открытие вида только читает `prInbox.verification`.
- Почему здесь: Ticket называет `src/renderer/pr-inbox/PrInboxView.tsx` и правую панель вида PR.
- Без него: у владельца не было способа поставить отметку, которой ждёт `land`.
- Требование: [Готово, когда, п. 3](../issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md#готово-когда)
- Риски и пробелы test-ов: `test/unit/pr-inbox-verification.test.tsx` — на fake bridge; e2e для кнопки нет.

## 7. `WORFY_GUARD_LOG` у Session-ов Claude и Codex

Code: `src/main/vendors/claude/options.ts:813-821` · key lines: 818

```ts
function sessionEnv(input: SessionOptionsInput): Env {
  const own: Env = {
    ...(input.kind === 'product' ? { [SESSION_KIND_VARIABLE]: 'product' } : {}),
    ...(input.epic !== undefined && input.epic !== '' ? { [EPIC_VARIABLE]: input.epic } : {}),
    ...guardVariables(input.unattended === true),
    ...(input.guardLog !== undefined && input.guardLog !== '' ? { [GUARD_LOG_VARIABLE]: input.guardLog } : {}),
  }
  return input.environment === undefined && Object.keys(own).length === 0 ? input.env : { ...input.env, ...input.environment, ...own }
}
```

- Что делает: в окружение Claude Code кладётся путь файла отказов Session-а; у Codex то же делает
  `src/main/vendors/codex/session.ts:968`. Файл один на Session: `<данные worfy>/guard-log/<id>.jsonl`.
- Почему здесь: Ticket называет `sessionEnv` и окружение Run-а Codex.
- Без него: guard ничего не пишет (без переменной лог выключен), и Run-у нечего читать.
- Требование: [Готово, когда, п. 1](../issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md#готово-когда)
- Риски и пробелы test-ов: `agent-options.test.ts`, `agent-query-factory.test.ts`, `codex-session.test.ts` и
  `app-registry-guard-log.test.ts` (папка реестра Session-ов приложения). Session-ы, которые worfy не запускал,
  отказов в Run history не дают. Файлы `guard-log/` никто не чистит.

## 8. Строки файла — в Journal видом `guard-deny`

Code: `src/main/autopilot/run.ts:4297-4311` · key lines: 4298, 4302, 4307

```ts
  private readGuardLogs(run: Run): Promise<void> {
    run.guardRead = run.guardRead.then(async () => {
      for (const [file, { tail, session }] of run.guardTails) {
        let refusals: GuardRefusal[]
        try {
          refusals = await tail.read()
        } catch (error) {
          console.warn(`[autopilot] ${run.projectId}: could not read the guard's refusals in ${file}`, error)
          continue
        }
        for (const refusal of refusals) await this.write(run, guardDenyFields(refusal, session, homedir()))
      }
    })
    return run.guardRead
  }
```

- Что делает: Run читает файлы своих Session-ов цепочкой (`guardRead`), так что строка не переносится дважды, и
  пишет каждую строку отказа в Journal. Читатель (`GuardLogTail`) берёт только целые строки и только отказы с
  момента, когда Run взял Session (`guardSince`). Чтение идёт на `result`, `background_tasks` и при отпускании Session.
- Почему здесь: Ticket называет `src/main/autopilot/` — место, где Run пишет Journal.
- Без него: отказ видел только агент.
- Требование: [Готово, когда, п. 1](../issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md#готово-когда)
- Риски и пробелы test-ов: `autopilot-run.test.ts` (3 test-а, чтение на `result` тоже) и `guard-deny.test.ts`, в том
  числе запуск настоящего `harness/hooks/guard.mjs`. Отказ после последнего `result` и до отпускания ловит только
  чтение при отпускании.

## 9. Блок Guard в Run history

Code: `src/renderer/flight-recorder/DetailPanel.tsx:483-494` · key lines: 484, 486, 489

```tsx
            <tr key={index} data-testid="run-history-guard-refusal">
              <td>{clock(Date.parse(refusal.at))}</td>
              <td>
                {refusal.agent ?? 'Orchestrator'}
                {refusal.ticket === undefined ? null : <span className="w-fr-muted"> ({refusal.ticket})</span>}
              </td>
              <td title={refusal.rule}>{guardRuleText(refusal.rule)}</td>
              <td>
                <code>{refusal.command === '' ? refusal.tool : refusal.command}</code>
              </td>
            </tr>
          ))}
```

- Что делает: строка блока — время, кто (`Orchestrator` у main Session), правило словами и команда. В шапке Run-а
  после причины остановки — `Guard · N refused`.
- Почему здесь: Ticket называет `RunHistoryView.tsx` и `DetailPanel.tsx`.
- Без него: отказы лежали бы в Journal, но на экране их не было бы.
- Требование: [Готово, когда, п. 2](../issues/10-отказы-guard-в-journal-и-run-history-кнопка-владельца.md#готово-когда)
- Риски и пробелы test-ов: «строка в конце Run-а» прочитана как строка в шапке после причины остановки — так в
  тексте Ticket-а не записано. `view.guard` сервиса проверяет `flight-recorder-service.test.ts`; e2e
  `test/e2e/flight-recorder.spec.ts` локально не запускался.

## 10. Что сознательно не меняли

- `harness/hooks/guard.mjs`: только строка шапки про `WORFY_GUARD_LOG`; файл параллельно правит Ticket 06.
- Правило путей проверок в приложении не повторено: вид PR и запись читают его у `land --verification`.

## 11. Как проверено

`bash harness/bin/tests/land-verification.test.sh` — exit 0 (65 проверок; на `land` из main — 10 падений, на `land`
раунда 1 — новые случаи красные); `land.test.sh`, `land-story.test.sh`, `land-epic-story.test.sh`,
`guard-verification.test.sh`, `plugin-neutral.test.sh` — exit 0; `pnpm lint`, `pnpm typecheck` — exit 0; unit и
contract test-ы затронутых модулей — exit 0; mutant-ы раунда review — все красные.

## Проверить себя

1. Почему щелчок, сделанный после нового push в PR, ничего не пишет?
   - Ответ: main заново читает head и отказывает, если он не тот, что показал вид: отметка одного commit-а ничего не
     говорит о следующем.
   - Строки: `src/main/github/owner-mark.ts:136`
2. Почему запись trail-а `.github/` требует отметки, хотя сама путём проверки не является?
   - Ответ: это папка, а по правилу fail-closed любая папка или glob требует отметки; простой путь требует её, когда
     это путь проверки или папка над ним, без отметки обходится только остальной простой путь.
   - Строки: `harness/bin/land:888`
3. Почему отказ guard-а не попадает в Journal дважды, хотя чтение запускают и `result`, и отпускание Session?
   - Ответ: чтения идут одно за другим через `guardRead`, а читатель двигает свой offset только на целые строки.
   - Строки: `src/main/autopilot/run.ts:4298-4310`

## 12. Что нашёл review и что осталось

> VERIFIED: rebase of the round-4b head bd0139f46 onto main after ticket 06 (#2392, f7bcc04ba); conflicts in the Session env resolved with both tickets' variables (checked by the Orchestrator, head ed9e368a2)
>
> - src/main/vendors/codex/session.ts: env = guardVariables of ticket 06 (guarded) → EPIC_VARIABLE when an Epic is set → WORFY_GUARD_LOG of ticket 10 when a log file is set; src/main/vendors/claude/options.ts: sessionEnv adds WORFY_GUARD_LOG next to guardVariables. guard.mjs auto-merged.
> - The fail-closed land rule and its tests are unchanged from bd0139f46 (VERIFIED in round 4b: verdict 2391-r4b).
> Checks: the branch contains origin/main (merge-base --is-ancestor); ci-ok on this head is the land condition.
