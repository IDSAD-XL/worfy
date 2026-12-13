# 03 — Повторное добавление Project не затирает его settings.json

Type: task
Status: claimed 2026-12-13T05:09Z
Branch: mutation-2026-12-13-r4/03
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H3

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7e9837745` `ProjectStore.add` (`src/main/projects/store.ts:306`) на каждом добавлении зовёт
`ensureProjectSettings` (`:319`), и тогда, когда Project уже есть в списке («already in the list»), и тогда, когда его
добавляют снова после удаления (папка данных Project-а остаётся). `ensureProjectSettings`
(`src/main/projects/settings.ts:223`) пишет значения по умолчанию, только если `settings.json` ещё нет: `:224` —
`if (!existsSync(settingsPath(projectDataDir)))`.

Выживший mutant: убрано `!existsSync(...)`, значения по умолчанию пишутся всегда. Test-ы остаются зелёными: ни один
test не добавляет Project дважды при своём `settings.json`. С таким кодом повторное «Add project» молча возвращает
действия Project-а к значениям по умолчанию: свои action templates, настройки humanReview и masking теряются.

## Что делаем

Добавить test в `test/unit/project-store.test.ts`: `store.add` папки; в её папке данных (`store.dataDir(id)`) записать
`settings.json` со своим action template (через `writeProjectSettings` из `src/main/projects/settings.ts`); `store.add`
той же папки ещё раз → `readProjectSettings` отдаёт тот же template.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/unit/project-store.test.ts`: с mutant-ом «убрать `!existsSync(...)`»
      (`src/main/projects/settings.ts:224`) он красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём
      worktree, запускает test (`node scripts/vitest-electron.mjs test/unit/project-store.test.ts`), снимает mutant
      (`git checkout -- src/main/projects/settings.ts`) и записывает оба exit code как evidence.
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `test/unit/project-store.test.ts` — критерии 1 и 2 (extend: новый блок после `ProjectStore.onChange`, `:51`)

## Где в коде

- `src/main/projects/settings.ts` — `ensureProjectSettings` (`:223`), условие (`:224`), `readProjectSettings` (`:42`), `writeProjectSettings` (`:65`).
- `src/main/projects/store.ts` — `add` (`:306`), вызов `ensureProjectSettings` (`:319`).
- `test/unit/project-store.test.ts` — fake git (`:15`), `addId` (`:22`), `beforeEach` (`:30`).
