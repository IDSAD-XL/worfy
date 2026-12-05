# Code story — worfy-prompt-privacy 09: Подсказки о границах, документ функции и «Secrets» по умолчанию у всех Project-ов

Kind: pr · Epic: worfy-prompt-privacy · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

После Ticket-ов 01–08 Masking работает, но выключен по умолчанию: решение владельца держало его выключенным, пока чат с
настоящими значениями и «Send as is» не готовы. Они готовы, и этот Ticket включает «Secrets» у всех Project-ов. Поле
ввода и меню щита не говорили, чего Masking не закрывает, а документа функции не было.

- Требование: [Что строить](../issues/09-подсказки-документ-и-secrets-по-умолчанию.md#что-строить)

## 2. Умолчание «Secrets» — чтением, без переписи файлов

Code: `src/shared/projects/action-templates.ts:297-308` · key lines: 303, 307

```ts
/**
 * Masking of a Project whose settings have no `masking` field: «Secrets» in Mask mode (worfy-prompt-privacy ticket 09).
 * A new Project and one connected before the field both read so, and so does a field this version cannot read. The
 * field is written only once the person changes Masking in Project settings, so a Project that has not chosen gets
 * «Secrets» with nothing rewritten on disk, and a saved choice — Off included — stays.
 */
export const DEFAULT_MASKING: ProjectMasking = { level: 'secrets', mode: 'mask' }

/** The Masking of `settings`: the saved one, or DEFAULT_MASKING when none is saved. */
export function projectMasking(settings: { masking?: ProjectMasking }): ProjectMasking {
  return settings.masking ?? DEFAULT_MASKING
}
```

- Что делает: Project без поля `masking` в `settings.json` — новый, подключённый до поля или с полем, которое эта
  версия не читает, — идёт по «Secrets» в режиме Mask. Сохранённый выбор (`settings.masking`) берётся как есть.
- Почему здесь: Ticket называет `src/shared/projects/action-templates.ts` для умолчания; Ticket 05 записал, что поле
  пишется только при изменении Masking человеком, чтобы этот Ticket мог включить «Secrets» тем, кто не выбирал.
  Миграция чтением, а не переписью файлов, — решение этого Ticket-а, записано в «Итог».
- Без него: каждый Project без выбора остаётся с Masking off, и ключ из вставленного лога уходит модели.
- Требование: [Готово, когда](../issues/09-подсказки-документ-и-secrets-по-умолчанию.md#готово-когда)
- Риски и пробелы test-ов: Project, где человек раньше сохранил Off, остаётся с Off — так задумано, test есть. Другие
  e2e-spec-и, которые шлют текст с похожими на секрет строками через настоящий Project, теперь маскируют их; локально
  e2e не запускались, их проверит CI.

## 3. Строки о границах в меню щита

Code: `src/renderer/session/composer/Masking.tsx:102-105` · key lines: 103, 104

```tsx
      <div className="w-masking__limits" data-testid="masking-limits">
        <span className="w-masking__note">Masking does not cover what the agent reads itself</span>
        <span className="w-masking__note">Masking can miss things</span>
      </div>
```

- Что делает: меню щита заканчивается двумя строками: Masking не закрывает то, что агент читает сам, и может пропустить
  значение.
- Почему здесь: Ticket называет `src/renderer/session/composer/Masking.tsx` для подсказок в меню щита; тексты — из
  spec-а, раздел «Интерфейс», решение советника 8.
- Без него: человек считает, что Masking закрывает всё, — риск «ложное чувство защиты» из spec-а.
- Требование: [Что строить](../issues/09-подсказки-документ-и-secrets-по-умолчанию.md#что-строить)
- Риски и пробелы test-ов: мутант «без второй строки» красный в `test/unit/masking-input-field.test.tsx`.

## 4. Подсказки поля: картинка и `@`-файл

Code: `src/renderer/session/composer/Masking.tsx:110-142` · key lines: 116, 117, 126, 129, 130

```tsx
/**
 * The files a prompt names with `@` (`@src/app.ts`, `@./notes/log.txt`): the agent reads them itself, so Masking never
 * sees what is in them. A word counts when it holds a `/` or a dot followed by a letter or digit: `@anna`, `@team.` and
 * an email (no space before its `@`) are no file.
 */
function fileReferences(text: string): string[] {
  const names = [...text.matchAll(/(?:^|\s)@([^\s@]+)/gu)].map((match) => (match[1] ?? '').replace(/[.,;:!?)]+$/u, ''))
  return [...new Set(names.filter((name) => /\/|\.[\p{L}\p{N}]/u.test(name)))]
}

/**
 * The boundary hints of the input field (worfy-prompt-privacy ticket 09, advisor's decision 8): an image in the field is
 * not checked, and a file named with `@` is read by the agent itself, without Masking. Shown only while the message's
 * Masking turns a category on: with Masking off nothing is checked anyway.
 */
export function MaskingBoundary({ text, images, masking }: { text: string; images: boolean; masking: InputMasking }) {
  if (!masking.ready || enabledCategories(masking.current.level, masking.current.categories).size === 0) return null
  const files = fileReferences(text)
  const notes = [
    ...(images ? ['Images are not checked: Masking reads the text of a message only'] : []),
    ...(files.length > 0 ? [`The agent reads ${files.map((file) => `@${file}`).join(', ')} itself, without Masking`] : []),
  ]
  if (notes.length === 0) return null
  return (
    <div className="w-masking__boundary" role="note" data-testid="masking-boundary">
      {notes.map((note) => (
        <span key={note} className="w-masking__note">
          {note}
        </span>
      ))}
    </div>
  )
}
```

- Что делает: при картинке среди вложений — «Images are not checked»; при словах после `@` с `/` или расширением —
  «The agent reads @… itself, without Masking». Знаки в конце предложения отбрасываются; email и голое `@name`
  подсказки не дают. При Masking off подсказок нет.
- Почему здесь: Ticket называет `Masking.tsx` и `MessageInput.tsx`; компонент лежит рядом со щитом, поле его только
  ставит. Правило распознавания `@`-файла по тексту — решение этого Ticket-а, записано в «Итог»: в worfy нет выбора
  файла через `@`.
- Без него: картинка с ключом на снимке экрана и `@`-файл с секретами уходят агенту без единого слова о том, что
  Masking их не видел.
- Требование: [Что строить](../issues/09-подсказки-документ-и-secrets-по-умолчанию.md#что-строить)
- Риски и пробелы test-ов: папка без точки и `/` (`@src`) подсказки не даёт; путь с пробелом обрывается на пробеле.
  Мутанты красные: картинка без подсказки; любое `@слово` как файл; подсказки при Masking off; знак в конце остаётся.

## 5. Место подсказок в поле

Code: `src/renderer/session/MessageInput.tsx:498-498` · key lines: 498

```tsx
  const boundary = <MaskingBoundary text={text} images={chips.some((chip) => chip.attachment.kind === 'image')} masking={masking} />
```

- Что делает: поле передаёт подсказкам свой текст, есть ли картинка среди вложений и Masking сообщения; блок стоит под
  вложениями, в обычном поле и в поле Product Session.
- Почему здесь: Ticket называет `src/renderer/session/MessageInput.tsx` для подсказок при картинке и `@`-файле.
- Без него: компонент есть, но поле его не показывает.
- Требование: [Что строить](../issues/09-подсказки-документ-и-secrets-по-умолчанию.md#что-строить)
- Риски и пробелы test-ов: вид подсказок (отступы, перенос длинного списка) test-ы не проверяют, его смотрит владелец.

## 6. Что сознательно не меняли

- Поле ввода Session Node на Canvas: щита Masking там нет, след Ticket-а его не называет.
- Русские переводы `docs/features/ru/projects.md` и `docs/features/ru/sessions.md` не правились: по `rules.md` в PR с
  поведением правится только английская страница. Новая страница `masking.md` — на двух языках, как требует Ticket.
- `src/main/projects/settings.ts` — только комментарий: миграции кодом не нужно.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/contract/masking-settings.test.ts test/unit/masking-input-field.test.tsx` до
  кода — exit 1, 7 красных; после — exit 0.
- Unit и contract test-ы модулей, которые правились: 44 contract-файла (1907 test-ов) — exit 0; 64 unit-файла — exit 1
  на двух test-ах `test/unit/project-settings-masking.test.tsx`, которые ждали Off у Project-а без поля; после их
  правки этот файл — exit 0, остальные 63 были зелёными.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `check-feature-docs`, `check-personal`, `evidence-check`) — exit 0.
- Мутанты, все красные: умолчание `off`; картинка без подсказки; любое `@слово` как файл; подсказки при Masking off;
  меню без строки «Masking can miss things»; знак в конце имени остаётся (красный после усиления test-а).
- `test/e2e/masking.spec.ts` правлен под «Secrets», локально не запускался — только в CI.

## Проверить себя

1. Человек раньше выбрал в Project settings Off. Что он получит после этого Ticket-а и почему?
   - Ответ: Off: сохранённое поле `masking` берётся как есть, умолчание действует только без поля.
   - Строки: `src/shared/projects/action-templates.ts:306-308`
2. Почему `anna@example.com` не даёт подсказки об `@`-файле, а `@README.md.` даёт — и какое имя она назовёт?
   - Ответ: в email перед `@` нет пробела или начала строки; у `README.md.` точка в конце отбрасывается, а точка с
     буквой внутри делает слово файлом — подсказка назовёт `@README.md`.
   - Строки: `src/renderer/session/composer/Masking.tsx:116-117`
3. Когда подсказок в поле нет, даже при картинке?
   - Ответ: когда Masking сообщения не включает ни одной категории (Off у Project-а и у щита) или поле без Masking
     (окно Linked machine).
   - Строки: `src/renderer/session/composer/Masking.tsx:126-126`

## 8. Что нашёл review и что осталось

> VERIFIED
>
> Round 1 of worfy-prompt-privacy 09 (boundary hints, the Masking feature page, and «Secrets» as the default level of every Project), head fee931824, depth medium, two lenses (correctness with test coverage, docs). No high or med finding. The default holds on every read path: main reads the setting through `projectMasking` (src/shared/projects/action-templates.ts:307) and every send — Autopilot, an Action, Link — goes through `Session.send` → `appSessionMasking` (app-registry.ts:80); the renderer takes the level from main; Off stays only outside a Project (masking-input.ts:177); a saved Off reads as Off; a missing field is not written to disk. No message an existing e2e spec or agent-script fixture sends holds anything the «Secrets» detectors catch, and a Project's own word list is empty by default. The page matches the code: categories and levels (categories.ts:18-25), detectors, the 4 MB file limit (masking.ts:50), the 1-hour table (store.ts:31), the slash-command rule (masking.ts:154-178), the 300-character sheet threshold (masking-input.ts:240); RU says what EN says; headers and README rows follow docs/features/README.md.
>
> Noted (low):
> - Masking.tsx:116 — the @-file hint fires on code (`@types/node`, a Python decorator `@app.route("/login")`), and misses a path in backticks.
> - Masking.tsx:129 — «Masking reads the text of a message only» is not exact: an attached text file is masked too (main/agent/session/masking.ts:19,448). «Masking does not read images» would be.
> - MessageInput.tsx:618 — the hint in the Product Session field has no test (a mutant without it stays green).
> - masking.md:68 and sessions.md:345 quote the image hint shorter than the UI string, and say «for each file» where the UI shows one line listing the files.
> - masking.md:61 — the review sheet opens only when Masking is ready and has a category on (`opensSheet`, masking-input.ts:252).
> - Open question, outside this PR: a Linked machine on a build before this change reads a missing field as Off, while «Project settings» on this machine shows «Secrets».
>
> Mutants: 4/5 red (`projectMasking` ignoring the saved choice; the regex without the space before `@`; hints with Masking off; an image not counted); the fifth is the Product Session field above. Commands (reviewers, head fee931824): masking and app-registry tests exit 0 (125); shared-registry tests exit 0 (369); check-feature-docs exit 0 (43 pages); feature-docs-lag exit 0.
>
> Review depth: medium — ticket «Кто:» line
> Review tokens: 242402

Code: `src/shared/projects/action-templates.ts:307-307` · key lines: 307

```ts
  return settings.masking ?? DEFAULT_MASKING
```
