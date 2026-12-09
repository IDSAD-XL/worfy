# Code story — worfy-agent-turn 12: Feature pages EN и RU, термин глоссария, статья Guide

Kind: pr · Epic: worfy-agent-turn · Ticket: 12 · PR: - · Language: ru

## 1. Что было не так

Английские страницы Ticket-ы 05–10 правили вместе с кодом, но не говорили, чего Sequence не показывает: старый ход
Codex, Subagent-ы Codex без шагов, Linked machine. Про бюджеты Ticket-а 11 страницы молчали. Русские переводы пяти
страниц отставали на 2–55 commit-ов, в `CONTEXT.md` не было терминов хода и Sequence, а Guide о Sequence и live Work
track ничего не говорил.

- Требование: [Что происходит](../issues/12-feature-pages-термин-и-guide.md#что-происходит)

## 2. Чего Sequence не показывает

Code: `docs/features/transcripts-and-usage.md:78-83` · key lines: 78, 79, 81, 82

```markdown
**What the Sequence does not show.** An older turn of a Codex Session is read from Codex only when you open it, by a
short `codex app-server`. Codex keeps no transcript of a Subagent, so each of its Subagents is one lifeline from its
start to its end with no steps on it. Such a turn has no journal of states and says nothing of one. A window on a
Project of a Linked machine reads no older turn of its Sessions: the channel of a turn is `local`, so the window asks
its own Machine, which has no transcript of that Session. The Sequence asks no model: there is no summary of a turn
and no diagram of a Session's states.
```

- Что делает: называет границы Epic-а словами раздела «Не в этом Epic-е» spec-а, как они влиты. Старый ход Codex
  читается только по просьбе человека (`turnOf` в `src/main/ipc/claude-home.ts`). Строку «нет журнала» вид пишет только
  для `vendor === 'claude'` (`src/renderer/agent-turn/SequenceView.tsx`). Каналы хода помечены `local`
  (`src/shared/ipc/claude-home.ts`), а `local`-канал окно на Linked machine шлёт своей Machine (`src/renderer/ipc.ts`).
- Почему здесь: Ticket называет `docs/features/transcripts-and-usage.md` и требует сказать, чего Epic не делает
  (п. 2 «Что строить»).
- Без него: человек с Codex Session искал бы шаги Subagent-ов в старом ходе, а на Linked machine — ход, которого там нет.
- Требование: [Что строить, п. 2](../issues/12-feature-pages-термин-и-guide.md#что-строить)
- Риски и пробелы test-ов: текст страницы test не проверяет, только пути (`node scripts/check-feature-docs.mjs`). Что
  именно пишет вид на Linked machine, не сказано: это зависит от ответа своей Machine, и test-а на это нет.

## 3. Live Work track на Linked machine

Code: `docs/features/work-track.md:209-213` · key lines: 211, 212

```markdown
A window on a Linked machine opens the Work track of a Project of that Machine while "Linked machines can work with my
Projects" is on. It is read on the Machine the Project is on, from that Machine's sources. Reading changes nothing, so
read-only access is enough. A Day or a Week that holds now is followed there too, and its changes come over the link;
access turned off lets the period go. Open in Sequence of the Span panel shows no turn there: the turn of a Session is
not read over the link ([Transcripts and usage](transcripts-and-usage.md)).
```

- Что делает: говорит, что live Day и Week идут и по link. `workTrack.watch` — канал `project`
  (`src/shared/ipc/work-track.ts`), и это проверяет test «over the link» в `test/contract/work-track-service.test.ts`.
- Почему здесь: Ticket называет `docs/features/work-track.md`. Spec выносит live Work track на Linked machine из
  Epic-а, но код Ticket-а 09 его делает, а страница описывает код.
- Без него: страница молчала бы о том, что окно на Linked machine следит за периодом, и спорила бы со spec-ом без слов.
- Требование: [Что строить, п. 1](../issues/12-feature-pages-термин-и-guide.md#что-строить)
- Риски и пробелы test-ов: e2e по link нет; есть только contract test адаптера link со stub-сервисом.

## 4. Guide: Topic Sessions сверен и со страницей Work track

Code: `src/renderer/guide/topics/sessions/topic.json:1-6` · key lines: 5

```json
{
  "sources": [
    { "page": "docs/features/sessions.md", "sha": "7f869dfe" },
    { "page": "docs/features/transcripts-and-usage.md", "sha": "6fb2efec" },
    { "page": "docs/features/work-track.md", "sha": "30e04050" }
  ],
```

- Что делает: новый раздел Topic-а о Work track сверен со страницей Work track. `30e04050` — последний commit main,
  который менял эту страницу; правка этого PR покажет в `node scripts/guide-lag.mjs` один commit после него.
- Почему здесь: Ticket оставляет выбор между разделом Topic-а `sessions` и новым Topic-ом; выбран раздел, как Epic
  overview стал частью Topic-а Workflow в #2857.
- Без него: `scripts/guide-lag.mjs` не узнал бы, что Topic отстаёт от страницы Work track.
- Требование: [Что строить, п. 4](../issues/12-feature-pages-термин-и-guide.md#что-строить)
- Риски и пробелы test-ов: прежние источники `sessions.md` и `transcripts-and-usage.md` остались на старых commit-ах:
  весь Topic против них не сверялся, только новая часть.

## 5. Test: Topic называет Sequence и Work track на двух языках

Code: `test/unit/guide-content.test.tsx:115-138` · key lines: 120, 127, 128, 129, 136

```tsx
describe('the Sequence and the live Work track in the Guide', () => {
  const PAGES = ['docs/features/transcripts-and-usage.md', 'docs/features/work-track.md']

  it('the Topic Sessions was checked against the pages of the Sequence and of Work track', () => {
    const pages = TOPIC_FILES.meta.get('sessions')?.sources.map((source) => source.page)
    for (const page of PAGES) expect(pages, page).toContain(page)
  })

  it('both texts of the Topic Sessions name the Sequence, a turn and the live Work track', () => {
    for (const language of ['en', 'ru'] as const) {
      const text = TOPIC_FILES[language].get('sessions')
      for (const part of [text?.summary.join('\n'), text?.underTheHood.text.join('\n')]) {
        expect(part, language).toContain('Sequence')
        expect(part, language).toContain('Work track')
        expect(part, language).toContain('Where time went')
      }
    }
  })

  it('the palette finds the Topic Sessions by «sequence», «turn» and «work track»', () => {
    const keys = GUIDE_TOPICS.find((topic) => topic.id === 'sessions')?.keys
    for (const key of ['sequence', 'turn', 'work track']) expect(keys, key).toContain(key)
  })
})
```

- Что делает: три проверки: Topic сверен с обеими страницами, оба текста называют Sequence, Work track и Where time
  went английскими именами UI в summary и в Under the hood, Command palette находит Topic по трём словам.
- Почему здесь: проверки содержания Topic-ов живут в `test/unit/guide-content.test.tsx`, рядом с test-ом Epic overview.
  `test/unit/guide.test.tsx` из «Где в коде» проверяет чистые функции Guide и не менялся.
- Без него: раздел можно было бы убрать из одного языка или из реестра, и общие test-ы Guide остались бы зелёными.
- Требование: [Что строить, п. 4](../issues/12-feature-pages-термин-и-guide.md#что-строить)
- Риски и пробелы test-ов: test проверяет имена, а не смысл абзаца; верность текста коду — на ревью.

## 6. Что сознательно не меняли

- Код не менялся: Ticket только документирует влитое.
- `docs/features/app-shell.md` описывает вход в Epic overview без ссылки на его страницу; файл вне «Где в коде».

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` — до правки exit 1 (три новых test-а красные),
  после — exit 0.
- 16 файлов test-ов Guide, palette и Feature pages — 342 test-а, exit 0.
- `node scripts/check-feature-docs.mjs` — exit 0; `node scripts/feature-docs-lag.mjs` — exit 0, отстающих 25 вместо 30;
  `node scripts/guide-lag.mjs` — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, все красные: без ключа «work track» в реестре, без источника `work-track.md` в `topic.json`, без
  «Where time went» в абзаце Under the hood `ru.json`.

## Проверить себя

1. Почему страница Work track говорит, что live Day и Week идут и на Linked machine, хотя spec выносит это из Epic-а?
   - Ответ: страница описывает код, а не план: `workTrack.watch` — канал `project`, и contract test «over the link»
     это проверяет. Расхождение со spec-ом записано в «Итог».
   - Строки: `docs/features/work-track.md:211`
2. Почему у старого хода Codex нет строки «This turn has no journal of states»?
   - Ответ: вид пишет её только для хода Claude Code; ход Codex журнал не читает и о нём молчит.
   - Строки: `docs/features/transcripts-and-usage.md:80`
3. Какой test станет красным, если убрать «Where time went» только из русского Under the hood Topic-а Sessions?
   - Ответ: «both texts of the Topic Sessions name the Sequence, a turn and the live Work track»: он ищет имя в summary и
     в Under the hood обоих языков.
   - Строки: `test/unit/guide-content.test.tsx:129`
