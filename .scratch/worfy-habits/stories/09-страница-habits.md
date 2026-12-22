# Code story — worfy-habits 09: Страница Habit-ов: всё поведение по влитому коду

Kind: pr · Epic: worfy-habits · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Страницу `docs/features/habits.md` писали по частям Ticket-ы 02, 03, 06, 07, 11 и `worfy-polish/254`. На ней не было
того, что Habit-ы не снимают, нескольких случаев, когда Session их не получает, и судьбы файла, исправленного руками.
Строки в `docs/features/README.md` не было совсем, ссылки на ADR-0126 — тоже.

- Требование: [Что делаем](../issues/09-страница-habits.md#что-делаем)

## 2. Кто Habit-ов не получает

Code: `docs/features/habits.md:97-105` · key lines: 97

````md
**Who gets none.**

- A Session in no Project, and a Session whose Project was removed from the list (its Habit file is not read).
- A Session whose folder is not inside the Project's root, such as a git worktree next to it: the Project is found by the
  folder alone. The chip under its input field still counts the Project's Habits.
- A Subagent of a Claude Session: it has its task from the Session's agent.
- A side question (`/btw`).
- worfy's one-shot requests: the draft of a Habit or of a Project's profile, a Code story, the terminal's AI, the narrator.
- The [Assistant](assistant.md), worfy's own agent over every Project.
````

- Что делает: собирает все случаи в один список; новые — Session в папке вне корня Project-а и Assistant.
- Почему здесь: п. 1 «Что делаем»: «кто получает, кто нет». Project ищется по папке Session-а (`sessionHabitsOf`, `src/main/agent/app-registry.ts`), а chip — по Node (`useSessionProject`, `src/renderer/session/cache-lines.ts`).
- Без него: владелец Session-а в worktree рядом с Project-ом видел бы число на chip-е и ждал бы Habit-ов, которых модель не получает.
- Требование: [Что делаем, п. 1](../issues/09-страница-habits.md#что-делаем)
- Риски и пробелы test-ов: test-а на расхождение chip-а и сообщения нет; это дефект кода, он назван в отчёте, а не исправлен.

## 3. Что Habit не снимает

Code: `docs/features/habits.md:107-114` · key lines: 107

````md
**What a Habit does not lift.** A Habit is text for the model and nothing else: no permission, hook or check of worfy
reads it. With a Habit on, these work as without it:

- the hooks of the Harness: a command or a write the guard refuses stays refused, and a red Gate still holds the turn
  ([Hooks](skills-agents-and-hooks.md#hooks));
- the permission mode of the Session ([Sessions](sessions.md)) and the approval policy of a run
  ([Auto-approval](auto-approval.md)): a request that goes to the owner still goes there;
- the checks Claude Code and Codex have of their own, Codex's sandbox among them.
````

- Что делает: говорит, что Habit — только текст для модели, и перечисляет, что работает как без него.
- Почему здесь: п. 1 «Что делаем»: «что Habit-ы не снимают (hook-и, встроенные проверки)»; правило — ADR-0126, пункт 5 решения.
- Без него: Habit можно принять за разрешение.
- Требование: [Что делаем, п. 1](../issues/09-страница-habits.md#что-делаем)
- Риски и пробелы test-ов: отдельного test-а нет; основание — ни один модуль разрешений, hook или проверка не читает Habit-ы (поиск по `src/` и `harness/`).

## 4. Файл, исправленный руками

Code: `docs/features/habits.md:119-126` · key lines: 119

````md
**A file edited by hand.** The Habit files lie in worfy's data folder, where a hand edit or an agent could write a text
the store's own checks would refuse. Before a message, the first 10 enabled Habits are taken, and one whose text is not
one line of 3 to 120 characters is then left out, with a line in the log that has its id and the reason, never its text.
The chip counts it all the same. A valid text goes to the model whoever wrote it. The guard of the Harness covers the
data folder: an agent's write there is refused in a Session no person is at and in every Codex Session, and asked of the
person in a manual Claude Code Session. It reads a command by its words, so a script that writes the file itself passes
([Hooks](skills-agents-and-hooks.md#hooks)). worfy does not watch the files: the next message reads such an edit, and an
open chip shows it once its popover is opened again.
````

- Что делает: описывает порядок (сначала первые 10 включённых, потом проверка текста), расхождение с chip-ом и границу guard-а Harness.
- Почему здесь: порядок задан в `sessionHabitsOf`; guard данных worfy — `harness/lib/protected-areas.cjs`.
- Без него: страница обещала, что число на chip-е всегда равно числу Habit-ов в сообщении.
- Требование: [Что делаем, п. 1](../issues/09-страница-habits.md#что-делаем)
- Риски и пробелы test-ов: порядок закрепляет `test/contract/habits-hook.test.ts`; что chip считает отброшенный Habit, test-ом не закреплено.

## 5. Судьба черновика

Code: `docs/features/habits.md:260-265` · key lines: 260

````md
**Saving.** The Session view shows, and the chip's popover opens with the draft in its **+ New habit** field and the
focus in it, whatever view the owner has gone to meanwhile; the draft replaces a text typed in the field before. Nothing
is saved until the owner presses Enter there; closing the popover saves nothing. Saved, the Habit belongs to this Project
and its source is `question`; a Habit typed after it, or after the field was emptied, is `typed` again. When no chip of
the Project is on the page any more as the draft arrives, because a Session of another Project or a Product Session is
shown, the draft is dropped without a word.
````

- Что делает: добавляет, что popover откроется поверх другого вида, черновик заменит набранный текст, а без chip-а Project-а он пропадёт молча.
- Почему здесь: п. 1 «Что делаем»: «Больше не спрашивай такое»; поведение — `openHabitDraft` в `src/renderer/session/habits-asks.ts` и `openDraft` в `src/renderer/session/HabitsChip.tsx`.
- Без него: пропавший черновик выглядел бы сбоем без объяснения.
- Требование: [Что делаем, п. 1](../issues/09-страница-habits.md#что-делаем)
- Риски и пробелы test-ов: test-а на исчезнувший chip нет.

## 6. Что сознательно не меняли

- Код: найденные расхождения названы в отчёте, а не исправлены.
- Русский перевод: его делают отдельной пачкой (ADR-0088).
- Предложения из повторов (Ticket 08) не описаны: их нет в коде.

## 7. Как проверено

- `node scripts/check-feature-docs.mjs` — exit 0.
- `pnpm lint` — exit 0; `pnpm typecheck` — exit 0.
- `node scripts/vitest-electron.mjs` на семи файлах test-ов Habit-ов, `transcript-hooks` и `check-feature-docs` — exit 0, 186 test-ов.
- `gate fast` не запускался: полный прогон делает CI.

## Проверить себя

### 1. Почему chip может показывать «Habits · 3», а сообщение уйти без единого Habit-а?
Ответ: chip берёт Project у Node, а сообщение — по папке Session-а; папка вне корня Project-а не даёт ни одного.
Строки: `docs/features/habits.md:97-105`

### 2. Habit говорит «пуш в main разрешён». Что изменится для guard-а?
Ответ: ничего: Habit читает только модель, а guard о нём не знает и откажет как раньше.
Строки: `docs/features/habits.md:107-114`

### 3. В файле 11 включённых Habit-ов, третий — с переводом строки. Сколько получит модель?
Ответ: девять: сначала берутся первые 10, потом отбрасывается негодный; одиннадцатый его не заменяет.
Строки: `docs/features/habits.md:119-126`
