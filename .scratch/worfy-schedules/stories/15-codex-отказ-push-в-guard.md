# Code story — worfy-schedules 15: Codex — отказ push и `gh pr create` scheduled run-а в hook guard Harness-а

Kind: pr · Epic: worfy-schedules · Ticket: 15 · PR: - · Language: ru

## 1. Что было не так

Unattended Codex идёт в Full access: запросов нет, и Approval policy push не видит. Guard Harness-а на Codex работает, но
`WORFY_UNATTENDED` стоит и у Autopilot-а, которому push нужен. Ticket 06 дал scheduled run-у свой признак
`WORFY_SCHEDULED_RUN`, а на Codex push scheduled run-а не держало ничто.

- Требование: [Что происходит](../issues/15-codex-отказ-push-в-guard.md#что-происходит)

## 2. Признак scheduled run-а на Codex и разбор `gh pr create`

Code: `harness/hooks/guard.mjs:2914-2931` · key lines: 2914, 2923, 2928

```js
const scheduledCodex = codex && process.env.WORFY_SCHEDULED_RUN === "1"
function ghCreatesPr(c) {
    const pos = []
    const args = c.w.slice(1)
    for (let k = 0; k < args.length && pos.length < 2; k++) {
        const a = args[k]
        if (a === "-R" || a === "--repo") k++
        else if (!a.startsWith("-")) pos.push(a)
    }
    return pos[0] === "pr" && (pos[1] === "create" || pos[1] === "new")
}
function refuseScheduled(c, what) {
    deny(
        `\`${c.w.join(" ")}\``.replace(/\s+/g, " ") +
            ` ${what}. A scheduled run does not push: it waits for a person. Leave the commits on the run's branch and say in your last message what is ready.`,
        "scheduled-push"
    )
}
```

- Что делает: `scheduledCodex` истинен только на Codex и только при `WORFY_SCHEDULED_RUN=1`. `ghCreatesPr` узнаёт
  `gh pr create` и alias `gh pr new` по первым двум словам без флагов, пропуская значение `-R`/`--repo`.
  `refuseScheduled` отказывает с правилом `scheduled-push` и причиной из Ticket-а.
- Почему здесь: `harness/hooks/guard.mjs` и правило push в `mergeSection` названы в Ticket-е. Почему на Claude Code
  отказа нет — там push держит hook worfy (Ticket 06, ADR-0118, вариант (г)).
- Без него: guard не отличал бы scheduled run от Autopilot-а и либо пропускал push обоих, либо отказывал обоим.
- Требование: [Что строить](../issues/15-codex-отказ-push-в-guard.md#что-строить)
- Риски и пробелы test-ов: разбор лексический — запись PR через `gh api …/pulls` и скрипт, который сам зовёт git,
  проходят. Mutant-ы «без Codex», «без признака», «признак как задан», «признак Autopilot-а» и «без `new`» красные.

## 3. Отказ до прежних правил push и merge

Code: `harness/hooks/guard.mjs:2942-2951` · key lines: 2944, 2950

```js
        if (c.prog === "git") {
            const push = gitPush(c)
            if (push && scheduledCodex) refuseScheduled(c, "pushes")
            if (push) {
                moved ??= "a git push"
                judgePush(push, c)
            }
        } else if (c.prog === "gh") {
            if (scheduledCodex && ghCreatesPr(c)) refuseScheduled(c, "opens a pull request")
            ghMerge(c, moved, asks)
```

- Что делает: каждый вызов git, в котором прежний `gitPush` видит push, и каждый `gh pr create` получают отказ раньше
  `judgePush` и `ghMerge`. `judgePush` смотрит только Project с Profile-ом; этот отказ — в любой папке.
- Почему здесь: Ticket велит узнавать команды тем же разбором, что и нынешние правила push; `mergeCalls` уже читает
  команды за `env`, `bash -c`, `eval` и ключевыми словами shell.
- Без него: признак был бы, а отказа не было.
- Требование: [Что строить](../issues/15-codex-отказ-push-в-guard.md#что-строить)
- Риски и пробелы test-ов: сбой разбора раздела 6 по-прежнему fail-closed для `git … push`, но не для `gh pr create`.
  Mutant-ы «без отказа push» и «без отказа `gh pr create`» красные.

## 4. Test-ы: отказ на Codex, прежнее поведение везде остальное

Code: `harness/hooks/tests/guard-merge.test.sh:364-376` · key lines: 366, 368, 370, 376

```bash
expect "scheduled run on Claude Code: gh pr create --fill -> allow" allow "$(bash_ 'gh pr create --fill' "$W")"
E=(LAND_CODE=0 WORFY_SCHEDULED_RUN=0)
expect "WORFY_SCHEDULED_RUN=0 on Codex: git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W" "$CODEX")"
E=(LAND_CODE=0 WORFY_SCHEDULED_RUN=true)
expect "WORFY_SCHEDULED_RUN=true on Codex (the marker is exactly 1): git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W" "$CODEX")"
E=(LAND_CODE=0 WORFY_UNATTENDED=1)
expect "Autopilot on Codex (WORFY_UNATTENDED alone): git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W" "$CODEX")"
expect "Autopilot on Codex: gh pr create --fill -> allow" allow "$(bash_ 'gh pr create --fill' "$W" "$CODEX")"
expect "Autopilot on Claude Code: git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W")"
expect "Autopilot on Claude Code: gh pr create --fill -> allow" allow "$(bash_ 'gh pr create --fill' "$W")"
rule "Autopilot on Codex: git push origin HEAD:main -> deny as before" push-main "$(bash_ 'git push origin HEAD:main' "$W" "$CODEX")"
E=(LAND_CODE=0)
expect "a manual Codex Session: git push -u origin HEAD -> allow" allow "$(bash_ 'git push -u origin HEAD' "$W" "$CODEX")"
```

- Что делает: держит вторую половину «Готово, когда»: Claude Code со scheduled run-ом, `WORFY_SCHEDULED_RUN=0` и
  `true` (признак — ровно `1`), Autopilot на обоих Vendor-ах и ручная Session Codex — push и `gh pr create` проходят, `push-main` держится.
  Девять случаев отказа выше этих строк (push без refspec, `git -C`, папка вне Project-а, `-R`, `gh pr new`, `bash -c`,
  Subagent Codex) были красными до правки. Во втором раунде добавлены `gh -R acme/shop pr create` и
  `gh --repo acme/shop pr new` — флаг до `pr`, где без пропуска значения `acme/shop` стал бы первым словом.
- Почему здесь: `harness/hooks/tests/guard-merge.test.sh` назван в Ticket-е как место test-ов правил push на Codex.
- Без него: mutant «отказ при любом Codex» или «по признаку Autopilot-а» прошёл бы незамеченным.
- Требование: [Готово, когда](../issues/15-codex-отказ-push-в-guard.md#готово-когда)
- Риски и пробелы test-ов: настоящий Codex не запускался — его вход в hook взят из прежней формы `turn_id` в test-е;
  Windows — только в CI.

## 5. Что сознательно не меняли

- Слова Run history для `scheduled-push` в `src/shared/autopilot/guard-deny.ts`: файл вне trail-а, блок Guard
  покажет сам id.
- REST-запись PR (`gh api …/pulls`) и fail-closed для `gh pr create` после сбоя разбора — Ticket их не называет.

## 6. Как проверено

- `bash harness/hooks/tests/guard-merge.test.sh` — до правки guard-а exit 1 (255 passed, 9 failed), после exit 0
  (264 passed); после второго раунда — exit 0 (267 passed).
- Девять mutant-ов guard-а на копии Harness-а через `HOOKS_DIR` — все красные; контрольная копия без mutant-а — exit 0.
  Второй раунд: «без пропуска значения `-R`/`--repo`» роняет два новых случая с флагом до `pr`, «признак — любое
  значение, кроме пустого и `0`» роняет случай `WORFY_SCHEDULED_RUN=true`.
- `node scripts/vitest-electron.mjs run` по test-ам guard-а (`guard-deny`, `verification-paths`,
  `guard-policy-parity`, `harness-codex-hooks`, `gitattributes`, `no-github-git`) — exit 0.
- `pnpm lint`, `pnpm typecheck`, `node scripts/check-feature-docs.mjs` — exit 0.

## Проверить себя

1. Почему Autopilot на Codex сохраняет push, хотя он тоже unattended?
   - Ответ: отказ смотрит только на `WORFY_SCHEDULED_RUN=1`; `WORFY_UNATTENDED` в условие не входит.
   - Строки: `harness/hooks/guard.mjs:2914`
2. Почему push scheduled run-а в папке без Profile-а тоже получает отказ, а прежние правила push там молчат?
   - Ответ: `refuseScheduled` зовётся до `judgePush`, который сам ищет Project и без него выходит.
   - Строки: `harness/hooks/guard.mjs:2944-2947`
3. Почему на Claude Code этого отказа нет?
   - Ответ: `scheduledCodex` требует Codex; на Claude Code push scheduled run-а держит hook worfy до ответа владельца.
   - Строки: `harness/hooks/guard.mjs:2914`

## 7. Что нашёл review и что осталось

> VERIFIED (round 3, CI fix; head b77510a446158e89528aa65c12f22d76cca812f1)
>
> PR #2593, worfy-schedules/15. Round 2 (5c52991f1) was VERIFIED; its CI was red on one deterministic shell test, bin/tests/plugin-neutral.test.sh («decision record numbers (adr-[0-9]{4}) in 1 lines»): a new guard.mjs comment named this project's ADR and epic.
> Delta (1 line, harness/hooks/guard.mjs:2909): the comment now says the work "waits on the run's branch for a person, as the owner decided for scheduled runs" — no ADR number, no epic name; no other `adr-NNNN` in the harness diff. Read by the orchestrator: a comment only.
>
> Act on: none
> Consider: none
> Noted: none
> Dismissed: none
>
> Ran (implementer): plugin-neutral.test.sh 38 passed exit 0 (with the normal HOME; the empty-HOME run is CI's), guard-merge.test.sh 267 passed exit 0, `pnpm lint`, story-check exit 0.
>
> Review depth: medium — the ticket (round 3: a one-line comment fix, read by the orchestrator)
> Review tokens: not measured

Code: `harness/hooks/guard.mjs:2909-2909` · key lines: 2909

```mjs
// nor opens a PR: its work waits on the run's branch for a person, as the owner decided for scheduled runs. On
```
