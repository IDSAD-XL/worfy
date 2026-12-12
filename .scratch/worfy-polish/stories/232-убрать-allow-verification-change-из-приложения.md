# Code story — worfy-polish 232: Убрать «Allow verification change» и поле Verification paths из приложения

Kind: pr · Epic: worfy-polish · Ticket: 232 · PR: - · Language: ru

## 1. Что было не так

Владелец 2026-12-07 убрал функцию путей проверки целиком; ticket 231 убирает её из Harness. В приложении от неё
оставались кнопка «Allow verification change» в виде PR (она читала `land --verification` и писала commit status
`owner`), список «Verification paths» в «Edit profile» (его main читал через `bin/profile --field verification.paths`)
и подписи правил guard-а `verification-path*` и `ticket-trail-edit` в Run history. После 231 `land` не знает режима
`--verification`, а `bin/profile` — поля `verification`: кнопка и список ссылались бы на то, чего нет.

- Требование: [Что происходит](../issues/232-убрать-allow-verification-change-из-приложения.md#что-происходит)

## 2. Обработчики вида PR без отметки владельца

Code: `src/main/ipc/pr-inbox.ts:39-58` · key lines: 40, 43, 57

```ts
/** The handlers over a reader, the drafts and the morning digest; tests pass their own. */
export function prInboxHandlers(
  inbox: () => Pick<PrInbox, 'ensureRead' | 'readOnOpen' | 'snapshot' | 'markSeen'>,
  drafts: PrReplyDraftsAccess = sharedDrafts,
  digest: () => Pick<PrInboxDigest, 'ask'> = sharedPrInboxDigest,
): HandlerModule {
  return [
    defineHandler(prInboxDigest, async () => digest().ask()),
    defineHandler(prInboxGet, async ({ projectId, opened }) => {
      // The view was opened (worfy-polish 125): a read out of turn, within the limits of readOnOpen.
      if (opened === true) await inbox().readOnOpen(projectId)
      else await inbox().ensureRead(projectId)
      return inbox().snapshot(projectId)
    }),
    defineHandler(prInboxMarkSeen, async ({ projectId, repo, number }) => inbox().markSeen(projectId, repo, number)),
    defineHandler(prInboxDrafts, ({ projectId, repo, number }) => drafts.sender().drafts(drafts.root(projectId), repo, number)),
    defineHandler(prInboxSaveDraft, ({ projectId, repo, number, item, body }) => drafts.sender().save(drafts.root(projectId), repo, number, item, body)),
    defineHandler(prInboxDiscard, ({ projectId, repo, number, item, body }) => drafts.sender().discard(drafts.root(projectId), repo, number, item, body)),
    defineHandler(prInboxSend, ({ projectId, repo, number, items }) => drafts.sender().send(drafts.root(projectId), repo, number, items)),
  ]
```

- Что делает: у `prInboxHandlers` больше нет четвёртого параметра `owner`, а в списке нет обработчиков
  `prInbox.verification` и `prInbox.allowVerification`. Вместе с ними удалены `sharedOwnerMark` (запуск
  `land --verification` и строка Health check «Allow verification change»), `src/main/github/owner-mark.ts`, схемы
  каналов в `src/shared/ipc/pr-inbox.ts` и `src/renderer/pr-inbox/VerificationChange.tsx` в виде PR.
- Почему здесь: ticket называет эти файлы в разделе «Где в коде» и требует удалить кнопку, `owner-mark.ts` и оба канала.
- Без него: вид PR запускал бы `land --verification` Harness-а, которого после 231 нет, и показывал бы ошибку под каждым PR.
- Требование: [Что строить, пункт 1](../issues/232-убрать-allow-verification-change-из-приложения.md#что-строить)
- Риски и пробелы test-ов: `test/unit/pr-inbox-view.test.tsx` проверяет, что выбранный PR шлёт только `prInbox.get`,
  `prInbox.markSeen` и `prInbox.drafts` и что текста «Allow verification change» нет. Что никакой код не зовёт удалённые
  каналы, проверяет только typecheck: карта `IpcContract` больше их не называет.

## 3. «Edit profile» читает только поля формы

Code: `src/main/ipc/profile-edit.ts:284-308` · key lines: 288, 291, 306

```ts
  return [
    defineHandler(profileEditRead, async ({ root }): Promise<ProfileEditRead> => {
      const checked = projectOf(root)
      if (checked === null) return { available: false, reason: 'not a Project of this Machine' }
      const [edit, fixed] = await Promise.all([
        runOrTooOld(profileSet, ['-C', checked, ...EDIT_ARGS, '--read']),
        runOrTooOld(profileSet, ['-C', checked, ...fieldArgs(PROFILE_FIXED_FIELDS), '--read']),
      ])
      if (edit === null || fixed === null) return { available: false, reason: PROFILE_SET_TOO_OLD }
      if (edit.code !== 0) throw failure(edit, '--read')
      if (fixed.code !== 0) throw failure(fixed, '--read')
      const read = readFields(edit)
      const fixedRead = readFields(fixed)
      const repos = await layouts.get(checked).then((layout) => layout.repos.length, () => 0)
      return {
        available: true,
        name: read.name,
        values: read.fields,
        fixed: fixedRead.fields,
        fixedFingerprint: fixedRead.fingerprint,
        interrupted: jsonOf(fixed.stdout)?.interrupted === true,
        severalRepos: repos > 1,
        fingerprint: read.fingerprint,
      }
    }),
```

- Что делает: `profileEdit.read` больше не запускает третье чтение — `bin/profile --field verification.paths` — и не
  кладёт в ответ `verificationPaths` и `verificationPathsMiss`. Вслед за этим удалены `readVerificationPaths` и
  параметр `exit` у `readField`/`runProfile` в `src/main/workflow/profile.ts` (его читало только это чтение), поля
  схемы в `src/shared/ipc/profile-edit.ts`, раздел формы в `EditProfile.tsx`, компонент `ReadOnlyList` и подписи
  `VERIFICATION_MISSING`. Схема ответа — обычный `z.object`: если worfy Linked machine старой версии ещё пришлёт эти
  поля, zod их отбросит, а не откажет.
- Почему здесь: ticket называет эти файлы и требует, чтобы Profile с ещё записанным `verification.paths` открывался и
  сохранялся без ошибки.
- Без него: после 231 `bin/profile` не знает поля, и форма показывала бы «update the Harness» под пустым разделом.
- Требование: [Что строить, пункт 2](../issues/232-убрать-allow-verification-change-из-приложения.md#что-строить)
- Риски и пробелы test-ов: contract test идёт через настоящий `bin/profile-set` этого дерева, где `verification` ещё
  есть. Что Profile откроется и после 231, где поле пропускается молча, этот test проверит только после rebase на 231.

## 4. Старые правила guard-а показываются своим id

Code: `src/shared/autopilot/guard-deny.ts:95-107` · key lines: 97, 105, 106

```ts
/**
 * The words of the guard's rule ids (the header of harness/hooks/guard.mjs) in the block «Guard» of Run history; a
 * rule this build does not know shows its id, and so do the rules of the removed verification paths in an older
 * Journal (`verification-path…`, `ticket-trail-edit`; worfy-polish 232).
 */
const RULE_WORDS: Readonly<Record<string, string>> = {
  'read-only-agent': 'write by a read-only agent',
  'interactive-shell': 'interactive command',
  'uncommitted-work': 'loses uncommitted work',
  'pipe-exit-code': 'pipe hides the exit code',
  'workflow-traces': 'workflow traces in the repository',
  'ticket-mark-subagent': 'ticket mark by a Subagent',
  'profile-set-merge-fields': 'profile field the merge depends on',
```

- Что делает: четыре правила убраны из `RULE_WORDS`. Строка journal-а с таким правилом разбирается как прежде, а
  `guardRuleText` возвращает id — так же, как для правила, которого сборка не знает.
- Почему здесь: ticket разрешает «общую подпись неизвестного правила или свою»; выбрана общая, потому что новых таких
  записей не будет. Почему не своя — не записано в ticket-е, это выбор implementer-а.
- Без него: Run history называла бы словами правила, которых guard больше не применяет.
- Требование: [Что строить, пункт 3](../issues/232-убрать-allow-verification-change-из-приложения.md#что-строить)
- Риски и пробелы test-ов: e2e `test/e2e/flight-recorder.spec.ts` ждёт теперь текст `verification-path`; локально он
  не запускался, только на CI.

## 5. Что сознательно не меняли

- `docs/features/gate-and-github.md`: строки 405 и 417–418 ещё ссылаются на удалённые файлы, и шаг
  `check-feature-docs` в `pnpm lint` красный. Страница в следе ticket-а 231, который идёт параллельно; PR вливается
  после 231.
- `test/fixtures/guard-log/refusals.jsonl` и test-ы `autopilot-run`, `autopilot-journal`, `flight-recorder-service`:
  в них `verification-path` — пример старой записи, которую разбор по-прежнему читает.

## 6. Как проверено

- До правки: 4 новых или изменённых test-а красные (`guard-deny`, `flight-recorder-detail`, `pr-inbox-view`,
  `profile-edit`) — exit 1.
- `node scripts/vitest-electron.mjs` по 54 test-файлам затронутых модулей — exit 0 (1944 test-а).
- `pnpm typecheck` — exit 0. `pnpm lint` — exit 1 только на `docs/features/gate-and-github.md` (ticket 231); eslint,
  `check-personal`, `codex-protocol --check`, `evidence-check --changed` — exit 0.
- Mutant-ы, оба красные: подпись `verification-path` возвращена в `RULE_WORDS`; `profileEdit.read` снова отдаёт
  `verificationPaths`.

## Проверить себя

1. Почему Profile со старым `verification.paths` не ломает «Edit profile», хотя приложение поле больше не знает?
   Ответ: форма читает и пишет через `bin/profile-set` только поля `PROFILE_EDIT_FIELDS`, а чтения
   `verification.paths` больше нет.
   Строки: `src/main/ipc/profile-edit.ts:288-291`
2. Что увидит человек в блоке «Guard» на старом Run-е с отказом `verification-path`?
   Ответ: id правила вместо слов: в `RULE_WORDS` его нет, и `guardRuleText` возвращает сам id.
   Строки: `src/shared/autopilot/guard-deny.ts:97-98`
