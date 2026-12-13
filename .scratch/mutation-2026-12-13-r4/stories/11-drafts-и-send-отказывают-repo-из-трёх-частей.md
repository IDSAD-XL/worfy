# Code story — mutation-2026-12-13-r4 11: Drafts и Send отказывают repo из трёх частей

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 11 · PR: - · Language: ru

## 1. Что было не так

Каналы drafts и Send ответов PR (`prInbox.drafts`, `prInbox.saveDraft`, `prInbox.discard`, `prInbox.send`) принимают
repository как `owner/name`. Mutation testing показал: если убрать `^` из `repoSchema`, все test-ы остаются зелёными,
потому что test-ы `test/contract/pr-inbox-send.test.ts` дают только правильный repo. С таким кодом вход `x/owner/name`
проходит проверку входа, и drafts и Send работают с путём, которого у GitHub нет.

- Требование: [Что происходит](../issues/11-drafts-и-send-отказывают-repo-из-трёх-частей.md#что-происходит)

## 2. Проверка, которую охраняет test

Code: `src/shared/ipc/pr-inbox.ts:248-249` · key lines: 249

```ts
/** A repository on GitHub as `owner/name`, as the draft file and the reply's path name it. */
const repoSchema = z.string().regex(/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/u)
```

- Что делает: пропускает только `owner/name`, где owner — буквы, цифры и `-`, ровно один `/`; через `pullInput` входит
  в схему входа всех четырёх каналов. Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет `repoSchema` (`:249`) как место выжившего mutant-а.
- Без него: строка с лишней частью доходит до handler-а, и из неё собираются имя файла drafts и адрес ответа.
- Требование: [Что происходит](../issues/11-drafts-и-send-отказывают-repo-из-трёх-частей.md#что-происходит)
- Риски и пробелы test-ов: test даёт один неверный вход, `a/b/c`; пустой owner, owner с `-` в начале и имя с
  недопустимыми символами по-прежнему без отдельного test-а.

## 3. Test: `a/b/c` отказан до handler-а во всех четырёх каналах

Code: `test/contract/pr-inbox-send.test.ts:594-614` · key lines: 596, 606, 608, 612, 613

```ts
  it('a repository of three parts (a/b/c): every drafts channel and Send refuse the input before the handler; owner/name still passes', async () => {
    const s = await setup([threadItem('The server drops one try.')])
    const handled = (['drafts', 'save', 'discard', 'send'] as const).map((method) => vi.spyOn(s.sender, method))
    const three = { ...pull, repo: 'a/b/c' }
    for (const [channel, input] of [
      ['prInbox.drafts', three],
      ['prInbox.saveDraft', { ...three, item: threadRef(), body: 'x' }],
      ['prInbox.discard', { ...three, item: threadRef(), body: 'x' }],
      ['prInbox.send', { ...three, items: [{ ...threadRef(), body: 'The server drops one try.' }] }],
    ] as const) {
      const answer = await s.call(channel, input)
      expect(answer.ok, channel).toBe(false)
      expect(answer.ok ? '' : answer.error, channel).toMatch(new RegExp(`^${channel.replace('.', '\\.')}: invalid input\\n`, 'u'))
    }
    for (const spy of handled) expect(spy).not.toHaveBeenCalled()
    expect(writes(s.gh)).toEqual([])
    expect(posted(s.gh)).toEqual([])
    // The repository as owner/name reads the drafts as before.
    expect(prReplyDraftsSchema.parse(ok(await s.call('prInbox.drafts', pull))).items).toHaveLength(1)
    expect(handled[0]).toHaveBeenCalledTimes(1)
  })
```

- Что делает: шлёт `repo: 'a/b/c'` в каждый из четырёх каналов и требует ответ `<канал>: invalid input` — текст отказа
  проверки входа в `registerIpc`; spy на методах `PrReplySender` показывает, что handler не вызван, а лог gh-stand-in-а —
  что в GitHub ничего не ушло. Затем правильный `owner/name` читает drafts через тот же `drafts`.
- Почему здесь: Ticket просит test в блоке `which reply, and where it goes` этого файла.
- Без него: ослабленная регулярка выживает, а отказ handler-а («not a repository of this Project») у Send скрыл бы её:
  поэтому test требует именно текст `invalid input` и не вызванный handler.
- Требование: [Готово, когда](../issues/11-drafts-и-send-отказывают-repo-из-трёх-частей.md#готово-когда)
- Риски и пробелы test-ов: последняя проверка (`toHaveBeenCalledTimes(1)`) нужна, чтобы spy заведомо видел вызовы: без
  неё `not.toHaveBeenCalled()` прошёл бы и у spy, который ничего не перехватывает.

## 4. Как проверено

- Mutant «убрать `^` из `repoSchema`»: `node scripts/vitest-electron.mjs test/contract/pr-inbox-send.test.ts` — exit 1,
  красный только новый test (`prInbox.drafts: expected true to be false`).
- Mutant «убрать `$` из `repoSchema`»: та же команда — exit 1.
- Mutant «`/` в классе символов owner»: та же команда — exit 1.
- Без mutant-а: та же команда — exit 0, 35 test-ов; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test требует текст `invalid input`, а не просто `ok: false`?
   Ответ: у Send repo не из Project-а отказывает и сам handler; без проверки текста и spy test был бы зелёным и с
   mutant-ом для `prInbox.send`.
   Строки: `test/contract/pr-inbox-send.test.ts:604-608`
2. Зачем в конце test-а правильный `owner/name` и `toHaveBeenCalledTimes(1)`?
   Ответ: они показывают, что отказ даёт именно форма repo, а spy на `drafts` действительно видит вызовы handler-а.
   Строки: `test/contract/pr-inbox-send.test.ts:612-613`
