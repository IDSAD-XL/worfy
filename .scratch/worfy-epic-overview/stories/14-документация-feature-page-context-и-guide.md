# Code story — worfy-epic-overview 14: Документация — feature page EN и RU, термин в CONTEXT.md, статья Guide

Kind: pr · Epic: worfy-epic-overview · Ticket: 14 · PR: - · Language: ru

## 1. Что было не так

Обзор Epic-а описывала только страница Epic frames: Ticket-ы 05–13 дописывали туда по абзацу, и описание вида на всё окно
жило на странице о рамке на Canvas. Своей страницы у обзора не было, на странице Workflow стояли три вкладки вместо
пяти, переводы на русский Epic frames, Workflow и Results отставали, в `CONTEXT.md` не было термина, а Guide об обзоре
молчал.

- Требование: [Что происходит](../issues/14-документация-feature-page-context-и-guide.md#что-происходит)

## 2. Правка по режимам на новой странице

Code: `docs/features/epic-overview.md:122-135` · key lines: 122, 128, 129, 133, 134

```markdown
- **Full mode.** **Done** keeps the edit in worfy's data folder; the repository and its checkout are not written. The
  section shows `not in main yet`, the file `<name> has an unsaved edit`, and the header has **Save** with the number of
  unsaved edits of the Project. **Save** hands them to the Orchestrator, which commits them to a branch from main and
  opens a docs PR, and a line says what was sent: `Sent N files to the Orchestrator for a docs PR`, `These edits were
  sent to the Orchestrator already`, or `Autopilot runs the Orchestrator: nothing was sent`. When main changed the file
  after the edit, the sections that differ are shown side by side, `Your edit, not in main yet` and `main now`, nothing
  is overwritten, and **Save** does not send that file.
- **Silent mode.** **Done** writes the section to the file in the Workflow folder; there is no mark and no **Save**, and
  no repository is written. When the file changed on disk since it was read (an agent, `bin/ticket`), nothing is
  written: the section is shown as `Your text` and `On disk now`, with **Edit again over the version on disk**, which
  opens the editor with the typed text over the new version, and **Discard your text**. The section has no plain
  **Edit** until the typed text is discarded. Both versions stay while another section is edited.
- **Undo** puts back the version before the last edit of the file, in both modes, up to ten edits back. A refused write
  stays: its `On disk now` side shows the file as **Undo** left it.
```

- Что делает: описывает, что делает «Done» в каждом режиме, что видно при конфликте с main или с диском и сколько правок
  назад идёт «Undo». Слова кнопок и строк — те, что рисует `src/renderer/epic-overview/SectionEditor.tsx`; «десять» —
  `KEPT_PER_FILE` в `src/main/storage/epic-edits.ts`.
- Почему здесь: Ticket называет новую страницу `docs/features/epic-overview.md`, а бриф требует сверять каждое
  утверждение с влитым кодом Ticket-ов 06–13, а не с их планами.
- Без него: человек в Silent mode не узнал бы, что «Done» уже пишет файл и «Save» там нет, а в Full mode — что main,
  изменивший файл, не перезаписывается.
- Требование: [Что строить, п. 1](../issues/14-документация-feature-page-context-и-guide.md#что-строить)
- Риски и пробелы test-ов: текст страницы test не проверяет — только пути (`node scripts/check-feature-docs.mjs`).
  Расхождение текста с кодом ловит только ревью линзы documentation.

## 3. Epic frames отдаёт обзор новой странице

Code: `docs/features/epic-frames.md:27-32` · key lines: 29, 31

```markdown
wide and at least 138 tall, as tall as its content. Columns are 24 apart and rows 12. Double click on a Ticket opens
focus mode. Double click anywhere else on the frame — its header, its columns, its empty space, but not one of its
buttons — opens the [Epic overview](epic-overview.md) over the whole main area: the Epic's spec, its Tickets with their
results, its materials and its work, editable by section; Esc or **Back** returns to the Canvas. A frame opened from
the Done shelf opens it the same way, so a closed Epic has its overview too. A double click on the empty plane still
creates a Note. The frame has no button of its own for the overview.
```

- Что делает: у рамки остаётся то, что относится к рамке, — двойной щелчок и рамка с полки Done; вкладки, правка,
  разговор с Orchestrator-ом, модули и test-ы обзора ушли на новую страницу.
- Почему здесь: Ticket называет `docs/features/epic-frames.md` среди правок; почему текст переносится, а не
  дублируется, не записано — README Feature pages говорит, что одна страница описывает один Feature или несколько
  близких.
- Без него: одно и то же поведение было бы описано на двух страницах и расходилось бы при следующей правке.
- Требование: [Что строить, п. 2](../issues/14-документация-feature-page-context-и-guide.md#что-строить)
- Риски и пробелы test-ов: ссылки из `app-shell.md`, `sessions.md` и `flight-recorder.md` на обзор не тронуты — эти
  страницы вне «Где в коде».

## 4. Guide: раздел Topic-а Workflow со своим источником

Code: `src/renderer/guide/topics/workflow/topic.json:1-5` · key lines: 4

```json
{
  "sources": [
    { "page": "docs/features/workflow.md", "sha": "74d5ad8d" },
    { "page": "docs/features/epic-overview.md", "sha": "10f35c69" }
  ],
```

- Что делает: Topic Workflow объявляет, что сверен и со страницей обзора; `scripts/guide-lag.mjs` будет считать
  отставание Topic-а и по ней, а Assistant называет Topic рядом со страницей (`guideTopicsOf`).
- Почему здесь: Ticket разрешает выбрать новый Topic или раздел Topic-а `workflow`; выбран раздел, причина — в «Итог»
  Ticket-а. SHA — основа ветки: commit самой страницы до merge неизвестен.
- Без него: Guide говорил бы об обзоре, но ни lag, ни Assistant не связали бы Topic со страницей обзора.
- Требование: [Что строить, п. 4](../issues/14-документация-feature-page-context-и-guide.md#что-строить)
- Риски и пробелы test-ов: после merge `guide-lag` покажет один commit отставания по `epic-overview.md` — сам commit
  этого PR.

## 5. Test-ы раздела Guide

Code: `test/unit/guide-content.test.tsx:87-110` · key lines: 94, 96, 103, 108

```tsx
// The Epic overview has its part in the Topic Workflow (worfy-epic-overview ticket 14), not a Topic of its own: the
// Topic is checked against the overview's page, both texts name it, and the palette finds the Topic by its name.
describe('the Epic overview in the Guide', () => {
  const PAGE = 'docs/features/epic-overview.md'

  it('the Topic Workflow was checked against the page of the Epic overview, which has its Russian translation', () => {
    const known = new Set([...trackedAtHead(), ...addedInTree()])
    expect(TOPIC_FILES.meta.get('workflow')?.sources.map((source) => source.page)).toContain(PAGE)
    expect(known.has(PAGE), PAGE).toBe(true)
    expect(known.has('docs/features/ru/epic-overview.md'), 'docs/features/ru/epic-overview.md').toBe(true)
  })

  it('both texts of the Topic Workflow name the Epic overview, by its English name', () => {
    for (const language of ['en', 'ru'] as const) {
      const text = TOPIC_FILES[language].get('workflow')
      expect(text?.summary.join('\n'), language).toContain('Epic overview')
      expect(text?.underTheHood.text.join('\n'), language).toContain('Epic overview')
    }
  })

  it('the palette finds the Topic Workflow by «epic overview»', () => {
    expect(GUIDE_TOPICS.find((topic) => topic.id === 'workflow')?.keys).toContain('epic overview')
  })
})
```

- Что делает: три проверки того, что видит человек: Topic сверен со страницей обзора и у неё есть перевод, оба текста
  Topic-а называют Epic overview английским именем UI, Command palette находит Topic по «epic overview».
- Почему здесь: Ticket называет `test/unit/guide-content.test.tsx` среди своих test-ов; остальные его проверки (оба
  языка, файлы Under the hood) уже идут по каждому Topic-у.
- Без него: раздел можно было бы убрать из одного языка или из реестра, и общие test-ы Guide остались бы зелёными.
- Требование: [Что строить, п. 4](../issues/14-документация-feature-page-context-и-guide.md#что-строить)
- Риски и пробелы test-ов: test проверяет имя, а не смысл абзаца: верность текста коду — на ревью.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` — до правки exit 1 (три новых test-а красные),
  после — exit 0.
- Все 15 файлов test-ов Guide и Feature pages (`guide-*`, `check-feature-docs`, `feature-docs-lag`,
  `feature-pages-line-ends`, `feature-pages-in-build`, `map-of-worfy-svg`, `palette-commands`) — 321 test, exit 0.
- `node scripts/check-feature-docs.mjs` — exit 0; `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.
- Mutant-ы, все красные: без источника в `topic.json`, без ключа «epic overview» в реестре, без имени в абзаце
  `ru.json`.

## Проверить себя

1. Почему у источника `epic-overview.md` в `topic.json` SHA основы ветки, а не commit самой страницы?
   - Ответ: страница появляется в этом PR, а его squash-commit до merge неизвестен; SHA должен быть commit-ом из истории,
     поэтому взята основа ветки, и lag после merge покажет один commit.
   - Строки: `src/renderer/guide/topics/workflow/topic.json:4`
2. Что делает «Done» в Silent mode, если `bin/ticket` переписал файл, пока человек правил раздел?
   - Ответ: ничего не пишет; показывает `Your text` и `On disk now` и даёт «Edit again over the version on disk» или
     «Discard your text», а обычного «Edit» у раздела нет, пока текст не отброшен.
   - Строки: `docs/features/epic-overview.md:130`, `docs/features/epic-overview.md:133`
3. Какой test станет красным, если убрать абзац об обзоре только из русского текста Topic-а?
   - Ответ: «both texts of the Topic Workflow name the Epic overview»: он ищет имя в summary и в Under the hood обоих языков.
   - Строки: `test/unit/guide-content.test.tsx:103`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> PR #2857 (worfy-epic-overview 14), head 5c7229b87, reviewed claim by claim by a reviewer agent at medium depth (docs-claims lens).
> Low, not blocking: docs/features/epic-overview.md:161-162 (and ru :161) says a PDF on a Linked machine keeps «Open in default app», but in a Linked machine's window that button only shows the toast «File is on <Machine>» (MaterialsTab.tsx:62-64, useFileElsewhere.ts:24) — the sentence moved here from epic-frames.md; docs/features/app-shell.md:432 and sessions.md:511 describe the entry to the overview without a link to epic-overview.md (outside the ticket's files).
> Checked and fine: the editor (one section per file, the draft kept until Done or Discard your text, a refused Silent write offers only «Edit again over the version on disk» and «Discard your text», Undo keeps the refused text — SectionEditor.tsx:184-210); Undo up to 10 edits (KEPT_PER_FILE); read-only cases match readOnlyReason; pictures 4 MB, PDFs 20 MB, Tickets 20 at a time, five latest results; every quoted button, UI string and IPC channel exists; nothing lost from epic-frames.md and the anchors exist; ru pages say the same as en, English terms kept in Latin; CONTEXT.md entry and the Library «Epic» field; the Guide workflow Topic (en/ru) matches the page.
> Reviewer commands: pnpm install --frozen-lockfile 0; typecheck 0; lint 0; check-feature-docs 0; guide-lag 0; feature-docs-lag 0; story-check 0; 37 Guide and feature-docs test files (1171 + 1413 tests) 0; 2 own mutants of the Guide content red.
>
> Review depth: medium — ticket 14
> Review tokens: 160396

Code: `docs/features/epic-overview.md:161-162` · key lines: 161

```md
The overview reads on the Machine of the Project. With Full access the edit, **Undo** and **Save** go there too. With
Read only access there is no **Edit** and no **Save**. A PDF keeps **Open in default app** and does not open in place. A
```

Code: `docs/features/app-shell.md:432-432` · key lines: 432

```md
- Open epic overview: one row per Epic, closed Epics too, the Epic in the detail. It opens the Epic overview over the
```
