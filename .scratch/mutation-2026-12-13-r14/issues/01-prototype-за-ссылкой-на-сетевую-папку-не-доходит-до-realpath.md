# 01 — prototype за ссылкой на сетевую папку не доходит до `realpath`: Windows не обращается к чужому host-у

Type: task
Status: done 2026-12-21T02:47Z
PR: #3193
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S26-M2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `d2e77091b` `resolvePrototypeFile` (`src/main/results/prototype-pages.ts:181`) находит файл prototype в папке
темы Product Session. Сначала он проверяет ссылки на пути: `if (await leadsToRemote(candidate, [topicDir], …)) return null`
(`:186`), и только потом зовёт `realpath` папки и файла (`:187`–`:188`). На Windows `realpath` ссылки (symlink) на
`\\host\share\…` заставляет систему обратиться к этому host-у и отдать ему учётные данные пользователя (NTLM) — ещё до
того, как путь отвергнут (worfy-windows ticket 18; для Card то же правило, `src/main/cards/protocol.ts:197`–`:200`).

Выживший mutant S26-M2: проверка `:186` удалена. Prototype `.html`, который ссылка на `\\host\share\x.html`, уходит в
`realpath`: Windows обращается к чужому host-у с учётными данными, а последующий ответ 404 (`:189`) ничего уже не
меняет. Ни один test этого не видит: у `resolvePrototypeFile` нет опции, через которую test увидел бы вызов `realpath`
(`PrototypeFileOptions`, `:163`–`:168`: только `paths` и `links`), а test-ы Card с настоящими ссылками идут только на
Windows (`test/contract/card-protocol.test.ts:145`).

## Что делаем

1. В `PrototypeFileOptions` добавить `real?: (path: string) => Promise<string>` и в `resolvePrototypeFile` звать
   `options.real ?? realpath` вместо `realpath` — как `CardFileOptions.real` (`src/main/cards/protocol.ts:186`, `:204`).
   По умолчанию поведение то же.
2. Добавить test в `test/contract/prototype-scheme.test.ts` (новый блок рядом с «the prototype scheme serves only the
   .html files…», `:76`). Он идёт на любой машине: модель диска Windows `windowsDisk` из `test/unit/windows-disk.ts`
   (`:73`; `linkTo` — `:28`, `FOLDER`/`FILE` — `:26`–`:27`) и `path.win32`, как блок Card (`card-protocol.test.ts:211`).
   - `disk = windowsDisk({ 'C:\\topic': FOLDER, 'C:\\topic\\remote.html': linkTo('\\\\worfy-no-such-host\\share\\x.html') })`;
   - `const real = vi.fn(async (path: string) => path)`;
   - `resolvePrototypeFile('C:\\topic', 'remote.html', { paths: win32, links: disk.links, real })` → `null`;
     `real` не вызван; `disk.contacts` пуст.
   - Для сравнения обычный файл: `'C:\\topic\\plain.html': FILE` → `real` вызван (test не проверяет ничего пустого).

С mutant-ом на шаге 2 `real` вызван с путём ссылки.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/prototype-scheme.test.ts`: с mutant-ом «удалена строка
      `if (await leadsToRemote(candidate, [topicDir], …)) return null`» (`src/main/results/prototype-pages.ts:186`)
      красный, без mutant-а — зелёный. Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/prototype-scheme.test.ts`), снимает mutant (возвращает строку) и
      записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/prototype-scheme.test.ts` exit 1 with mutant S26-M2 (leadsToRemote check removed), exit 0 without · mac - · 86f187857b58ee1f7b78091fad1043d774896dc0
- [ ] `PrototypeFileOptions` имеет `real`; без неё `resolvePrototypeFile` зовёт `realpath`, как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/prototype-scheme.test.ts` exit 0; mutant real option ignored exit 1 · mac - · 86f187857b58ee1f7b78091fad1043d774896dc0
- [ ] Ни один существующий test не изменён; остальные test-ы файла и `test/contract/prototype-viewer.test.ts` зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/prototype-scheme.test.ts test/contract/prototype-viewer.test.ts` exit 0 (54 tests) · mac - · 86f187857b58ee1f7b78091fad1043d774896dc0
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0, `pnpm typecheck` exit 0 · mac - · 86f187857b58ee1f7b78091fad1043d774896dc0

## Тесты

- `test/contract/prototype-scheme.test.ts` — критерии 1 и 2 (extend: новый блок рядом с `:76`; модель `test/unit/windows-disk.ts`)
- `test/contract/prototype-viewer.test.ts` — критерий 3 (без изменений)

## Где в коде

- `src/main/results/prototype-pages.ts` — `PrototypeFileOptions` (`:163`–`:168`), `resolvePrototypeFile` (`:181`, проверка ссылок `:186`, `realpath` `:187`–`:188`).
- `src/main/cards/protocol.ts` — образец: `CardFileOptions.real` (`:186`), `options.real ?? realpath` (`:204`).
- `test/contract/prototype-scheme.test.ts` — импорт из `prototype-pages` (`:18`–`:30`), блок `:76`.
- `test/unit/windows-disk.ts` — `linkTo` (`:28`), `WindowsDisk` (`:41`, `contacts`), `windowsDisk` (`:73`).

## Итог

- `PrototypeFileOptions` получил `real?: (path: string) => Promise<string>` (`src/main/results/prototype-pages.ts:169`);
  `resolvePrototypeFile` зовёт `options.real ?? realpath` (`:185`, вызовы `:190`–`:191`), как `CardFileOptions.real`.
  Без опции поведение прежнее: `createPrototypeHandler` передаёт свои options как есть.
- Новый блок «a prototype behind a link to a network share is refused before realpath» в
  `test/contract/prototype-scheme.test.ts:81`: модель диска Windows (`test/unit/windows-disk.ts`) и `path.win32`, идёт на
  любой машине. Ссылка `C:\topic\remote.html` → `\\worfy-no-such-host\share\x.html` даёт `null`, `real` не вызван,
  `disk.contacts` пуст, ссылка прочитана (`readlink`); обычный `plain.html` доходит до `real` для папки и для файла.
- Код и сейчас верен: проверка ссылок стоит до `realpath`. Существующие test-ы не тронуты (в файле правлены только
  строки import); оба файла — 54 passed.
- Mutant S26-M2 (удалена строка `leadsToRemote`, `:189`) — exit 1, `real` вызван 2 раза. Без mutant-а — exit 0.
- Ещё два mutant-а, тоже красные (exit 1): `leadsToRemote` без `links: options.links` (читает настоящий диск и не видит
  ссылку) и `const real = realpath` (опция `real` не работает, `real.mock.calls` пуст).
