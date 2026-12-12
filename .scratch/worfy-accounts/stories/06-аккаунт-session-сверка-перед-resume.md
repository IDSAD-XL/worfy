# Code story — worfy-accounts 06: Аккаунт Session — запись рядом с Vendor-ом, сверка перед `resume`, только чтение и New session

Kind: pr · Epic: worfy-accounts · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Session помнила только свой Vendor (ADR-0095). После Ticket-а 05 у Project-а есть аккаунт, но смена аккаунта
Project-а ничем не мешала продолжить старую Session: `resume` Orchestrator-а, Session Node-а или scheduled run после
перезапуска шёл бы под новым аккаунтом, и разговор одной организации продолжился бы в другой.

- Требование: [Что происходит](../issues/06-аккаунт-session-сверка-перед-resume.md#что-происходит)

## 2. Правило сверки — одно на все виды Session

Code: `src/shared/vendors/account.ts:124-128` · key lines: 125, 127

```ts
export function sameSessionAccount(recorded: SessionAccount | null, current: SessionAccount, vendor: VendorId): boolean {
  if ((recorded?.account ?? firstVendorAccountId(vendor)) !== current.account) return false
  const was = recorded?.signInFingerprint ?? null
  return was === null || current.signInFingerprint === null || was === current.signInFingerprint
}
```

- Что делает: запись без аккаунта считает первым аккаунтом Vendor-а; id должны совпасть; отпечатки входа сравниваются,
  только когда известны оба. Новый вход в папке того же аккаунта (другой отпечаток) делает старые Session-ы только
  читаемыми.
- Почему здесь: модуль модели Vendor account Ticket-а 03; функцию зовут правило Resume, `NodeSessions` и
  `Orchestrators`, так что правило одно. Почему неизвестный отпечаток не отказывает — не записано в Ticket-е; так
  Session, начатая до подтверждённого входа, остаётся продолжаемой.
- Без него: каждый вид Session сверял бы по-своему, и Node, сохранённый до этого Ticket-а, без поля `account` не
  возобновлялся бы вовсе.
- Требование: [Что строить, п. 3](../issues/06-аккаунт-session-сверка-перед-resume.md#что-строить)
- Риски и пробелы test-ов: отпечаток, известный только с одной стороны, пропускает `resume` — это сознательно, но test
  на смену входа есть только для случая, когда известны оба.

## 3. Отказ в правиле Resume

Code: `src/main/agent/resume.ts:55-58` · key lines: 56, 57

```ts
  if (input.recorded === undefined) return refuse('unknown')
  if (input.account !== undefined && !sameSessionAccount(sessionAccountOfRecord(input.account.session, input.recorded), input.account.project, input.account.vendor)) {
    return refuse('account')
  }
```

- Что делает: после проверок живого процесса и transcript-а, до проверки папки, отказывает с причиной `account` —
  «Started under another account». Аккаунт записи — из `data` Node-а, иначе из папки аккаунта, где лежит transcript
  (поле `account` истории Ticket-а 02).
- Почему здесь: Ticket называет `src/main/agent/resume.ts` для сверки перед `resume`; Resume, Start, Continue,
  `resumable` и Fork from here в `NodeSessions` проходят через `resumeVerdict`.
- Без него: Session Node возобновлялся бы под аккаунтом Project-а, каким бы ни был аккаунт его записи.
- Требование: [Что строить, п. 3](../issues/06-аккаунт-session-сверка-перед-resume.md#что-строить)
- Риски и пробелы test-ов: старая сборка на Linked machine не знает причины `account` в `resumeRefusalSchema`;
  проверки на такой связке нет.

## 4. Каждый процесс Session — под аккаунтом её записи

Code: `src/main/agent/session.ts:1190-1191` · key lines: 1191

```ts
      // The account of the Session's record (worfy-accounts ticket 06): every process of the Session, a Restart's too.
      ...(this.launch.account === undefined ? {} : { account: this.launch.account }),
```

- Что делает: аккаунт, записанный при старте Session в `SessionLaunch.account`, уходит в `SessionStart.account`
  каждого её процесса — после сбоя, Restart и перехода между attended и unattended (`becomeAttended` тоже его
  сохраняет).
- Почему здесь: п. 2 Ticket-а — «аккаунт берётся из записи Session, а не перечитывается из настроек Project-а».
- Без него: Restart после смены аккаунта Project-а запустил бы процесс той же Session под новым аккаунтом.
- Требование: [Что строить, п. 2](../issues/06-аккаунт-session-сверка-перед-resume.md#что-строить)
- Риски и пробелы test-ов: env процесса из аккаунта пока не строится — это Ticket 08; test-ы проверяют, что аккаунт
  доходит до `SessionStart`, а не папку процесса.

## 5. Orchestrator — новая Session, как при смене Vendor-а

Code: `src/main/agent/orchestrator.ts:709-718` · key lines: 710, 715, 716, 717

```ts
  private takeAccount(entry: Entry): boolean {
    const project = this.deps.account?.(entry.projectId, entry.vendor) ?? null
    if (project === null) {
      entry.account = null
      return false
    }
    const same = sameSessionAccount(entry.savedAccount, project, entry.savedVendor)
    entry.account = same ? continuedSessionAccount(entry.savedAccount, project) : project
    return !same
  }
```

- Что делает: при старте Orchestrator-а сравнивает аккаунт сохранённой Session с аккаунтом Project-а. Другой —
  `take` отвечает «да», и `leaveSession` начинает новую Session; Node держит прежние `sessionId`, аккаунт и стоимость
  до первого `init`, где пишется новый аккаунт.
- Почему здесь: Ticket — «Orchestrator и Autopilot — новая Session, как при смене Vendor-а (ADR-0095)»; Vendor-у здесь
  же отвечает `takeVendor`.
- Без него: Orchestrator после смены аккаунта Project-а продолжал бы сохранённую Session под новым аккаунтом.
- Требование: [Что строить, п. 3](../issues/06-аккаунт-session-сверка-перед-resume.md#что-строить)
- Риски и пробелы test-ов: без зависимости `account` (test-ы и сборки без неё) ничего не сверяется — так прежние
  test-ы остались без изменений; подключение в приложении проверяет `test/contract/app-orchestrators-account.test.ts`.

## 6. Scheduled run после перезапуска не продолжается под другим аккаунтом

Code: `src/main/agent/node-sessions.ts:751-755` · key lines: 754, 755

```ts
    // Never continued under another account than its Node records (worfy-accounts ticket 06): the run ends Interrupted.
    const recorded = readSessionAccount(node.data)
    const project = this.accountOf(projectId, start.vendor)
    if (project !== null && !sameSessionAccount(recorded, project, start.vendor)) throw new Error(RESUME_LABELS.account)
    const account = project === null ? null : continuedSessionAccount(recorded, project)
```

- Что делает: продолжение scheduled run после перезапуска бросает «Started under another account», и
  `ScheduledRuns.afterRestart` ставит исход Interrupted; совпало — процесс идёт под аккаунтом записи.
- Почему здесь: ADR-0108, Amendment 2026-12-05 — run, который не продолжился, кончается Interrupted.
- Без него: unattended run Schedule-а продолжался бы под новым аккаунтом без человека рядом.
- Требование: [Что строить, п. 3](../issues/06-аккаунт-session-сверка-перед-resume.md#что-строить)
- Риски и пробелы test-ов: `test/unit/schedule-run-outcome.test.ts` проверяет исход на отказе с этим текстом, а сам
  отказ — `test/contract/node-sessions-account.test.ts`; вместе, одним test-ом, они не прогоняются.

## 7. Что сознательно не меняли

Согласие Schedule-а (ADR-0118, п. 3) не тронуто: снимает ли его смена аккаунта — открытый вопрос владельцу (Ticket 05).
`src/main/schedules/store.ts` и `src/main/vendors/claude/fork-copy.ts` не менялись: строку run-а пишет `run.ts`, отказ
Fork стоит в `NodeSessions.fork` до копирования. Своей кнопки New session на read-only Node нет: отказ виден строкой
проблемы Node-а, New session — в sidebar. Env процесса из аккаунта — Ticket 08.

## 8. Как проверено

- Красные до кода, зелёные после: `test/unit/resume-rule.test.ts`, `test/contract/node-sessions-account.test.ts`,
  `test/contract/app-orchestrators-account.test.ts`, `test/unit/live-sessions.test.ts`,
  `test/unit/autopilot-journal.test.ts` с `test/contract/autopilot-journal*.test.ts`,
  `test/unit/schedule-run-outcome.test.ts` — `node scripts/vitest-electron.mjs` exit 0.
- Все 215 файлов unit и contract test-ов, которые импортируют затронутые модули, — exit 0 (после правки ожидания
  ключей схемы в `test/contract/orchestrator.test.ts`).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Мутанты: без отказа `account` в `resumeVerdict` — красные 9; без аккаунта в `SessionStart` — красные 4; `takeAccount`
  всегда «тот же» — красные 5.
- gate не запускался (бриф), e2e — нет.

## Проверить себя

1. Почему Node, сохранённый до этого Ticket-а, по-прежнему возобновляется, хотя в его `data` нет `account`?
   - Ответ: запись без аккаунта считается первым аккаунтом Vendor-а, а Project без выбора тоже на первом аккаунте.
   - Строки: `src/shared/vendors/account.ts:125`
2. Что не даст Restart-у Session пойти под аккаунтом, который Project выбрал уже после её старта?
   - Ответ: процесс берёт аккаунт из `launch` Session, записанного при её старте, а не из настроек Project-а.
   - Строки: `src/main/agent/session.ts:1191`
3. Что видит Node Orchestrator-а между стартом новой Session на другом аккаунте и её первым `init`?
   - Ответ: прежние `sessionId`, аккаунт и стоимость: `takeAccount` только ставит `entry.account`, данные Node-а
     меняет `init`.
   - Строки: `src/main/agent/orchestrator.ts:716`, `src/main/agent/orchestrator.ts:717`

## 9. Что нашёл review и что осталось

> VERIFIED: the one-line e2e fix after land red
>
> PR #2846 (worfy-accounts 06), head 0f1a2fa78, delta checked by the orchestrator (git diff dfe38941f..0f1a2fa78).
> - The land run on dfe38941f was red in macos-e2e and windows-e2e: test/e2e/new-session.spec.ts:298 compared a finished worfy Session's Node data with toEqual and no `account`; the Node now carries `account: 'claude-first'` (the behaviour this ticket adds). The delta adds that field to the expectation; nothing else changes.
> - Every other e2e check of Node data with `vendor` uses toMatchObject, so no other spec expects the old shape.
> Checked by: git diff, grep over test/e2e. No local e2e (CI runs them).
>
> Review depth: high — delta of a high-depth ticket, checked by the orchestrator
> Review tokens: not measured

Code: `test/e2e/new-session.spec.ts:298-298` · key lines: 298

```ts
    expect((await nodes(window)).find((node) => node.id === `session:${FINISHED}`)?.data).toEqual({ origin: 'worfy', vendor: 'claude', account: 'claude-first', sessionId: FINISHED })
```
