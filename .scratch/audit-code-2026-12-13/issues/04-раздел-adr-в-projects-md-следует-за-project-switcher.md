# 04 — Страница projects.md описывает секцию ADR так, как она работает: по Project switcher

Type: task
Status: claimed 2026-12-13T00:16Z
Blocked by: —
Source: [spec.md](../spec.md), раздел «Находки», «Документация», находка documentation-1

Кто: агент. Глубина review — `medium`.

## Что делаем

На коммите аудита `47411d7e9` страница функции Project-ов противоречит коду и соседней странице:

- `docs/features/projects.md:700-701`, абзац **The ADR section.**: «It shows the active Project's ADRs whatever the
  sidebar's Project switcher says».
- Код следует за Project switcher (выбор в sidebar: «All Projects» или один Project): doc-комментарий
  `src/renderer/shell/sidebar/AdrSection.tsx:15-23` — ADR открытого Project-а, а под «All» с несколькими Project-ами
  сначала ADR открытого Project-а, потом ADR каждого другого Project-а машины, у которого они есть, под его именем.
  Клик по ADR другого Project-а сначала открывает этот Project.
- `docs/features/app-shell.md:105-106` говорит так же, как код: «Each of Sessions, Epics and ADR shows the open
  Project's list first, then the list of every other Project that has one, each under its name».
- Русский перевод повторяет ту же ошибку: `docs/features/ru/projects.md:597-598` («Она показывает ADR активного
  Project-а, что бы ни говорил Project switcher sidebar»).

Что меняется: предложение на обеих страницах заменяется описанием, которое совпадает с кодом и с
`docs/features/app-shell.md:105-106`: секция показывает ADR Project-ов, которые выбрал Project switcher; под «All» —
сначала открытого Project-а, потом других, каждый под своим именем; клик по ADR другого Project-а открывает этот
Project. PR только про документы, поэтому русская страница правится в том же PR (по правилам проекта в PR с поведением
правится только английская страница, здесь поведения нет).

Границы: код (`AdrSection.tsx`) и остальной абзац (строка, заголовок, статус ADR) не меняются.

## Готово, когда

- [ ] `grep -n 'whatever the sidebar' docs/features/projects.md` — пусто; новое предложение совпадает по смыслу с
      `docs/features/app-shell.md:105-106` и с doc-комментарием `AdrSection.tsx:15-23`.
- [ ] `grep -n 'что бы ни говорил Project switcher' docs/features/ru/projects.md` — пусто; русская страница говорит то же,
      что английская.
- [ ] `node scripts/check-personal.mjs`, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- Test-ов нет: PR меняет только документы. Проверка — две команды `grep` из «Готово, когда».

## Где в коде

- `docs/features/projects.md` — абзац **The ADR section.** (`:700`).
- `docs/features/ru/projects.md` — абзац **Секция ADR.** (`:597`).
- `src/renderer/shell/sidebar/AdrSection.tsx` — doc-комментарий (`:15-23`), как работает секция.
- `docs/features/app-shell.md` — **The Project switcher** (`:103-106`), согласованная формулировка.
