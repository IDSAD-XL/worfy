# 04 — двоичный файл с байтом NUL уходит агенту как есть

Type: task
Status: done 2026-12-13T09:41Z
PR: #3039
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находка S15-M1

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `7aa0b65d9` Masking (замена секретов и личных данных placeholder-ами до отправки агенту) маскирует и файлы,
приложенные к сообщению: `maskedFile` (`src/main/agent/session/masking.ts:623`) читает файл через `textOf` (`:198`) и,
если в тексте что-то замаскировано, отдаёт агенту копию в UTF-8. Двоичный файл `textOf` текстом не считает:
`if (bytes.includes(0)) return null` (`:201`), и `maskedFile` отдаёт его как есть (`:635`).

Выживший mutant S15-M1: `if (bytes.includes(0)) return null` → `if (false) return null`. Двоичный файл с байтом NUL —
PDF или zip, внутри которого ASCII-ключ или e-mail, — читается как текст (UTF-8, а если байты не UTF-8 — Latin-1),
маскируется и пишется копией в UTF-8. Агент получает испорченный файл. Test «a UTF-16 text file with a BOM is masked
into a copy; a file with NUL bytes and no BOM goes as it is» (`test/contract/masking-send.test.ts:325`) строит свой
`data.bin` как UTF-16LE без BOM (`:335`–`:336`): в нём ключ перемежается байтами NUL, detector ничего не находит, текст
не меняется, и уходит оригинал — с mutant-ом и без.

## Что делаем

Добавить test в `test/contract/masking-send.test.ts`, блок «what Session.send keeps as it is on %s» (`:256`,
`describe.each` по обоим Vendor-ам), рядом с `:325`; хелпер `harness` (`:105`), ключ `KEY` (`:53`).

1. `data.bin` = байт `0x00`, за ним ASCII `token=${KEY}\n`:
   ``Buffer.concat([Buffer.from([0x00]), Buffer.from(`token=${KEY}\n`)])``.
2. Вложение `{ kind: 'file', name: 'data.bin', path, size, copied: true }`, `await h.turn(() => h.session.send('one file', [file]))`.
3. `h.sent()[0]` содержит путь `data.bin` и ни одного пути под `h.copiesDir`.

С mutant-ом ASCII-часть находит detector, и вместо оригинала уходит маскированная копия под `h.copiesDir`.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/masking-send.test.ts` (оба Vendor-а): с mutant-ом «`if (bytes.includes(0)) return null`
      → `if (false) return null`» (`src/main/agent/session/masking.ts:201`) красный, без mutant-а — зелёный.
      Исполнитель ставит mutant в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/masking-send.test.ts`), снимает mutant
      (`git checkout -- src/main/agent/session/masking.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 1 with mutant S15-M1 (if (false) return null), 2 failed (claude, codex); exit 0 without it, 38 passed · mac - · 54e4b01aca1e1210d7be4ef10aea73b48d1df820
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 1 with each mutant (S15-M1 if (false), indexOf(0) > 0, bytes[0] === 0), 2 failed each (claude, codex); exit 0 without them, 38 passed · mac - · ec9e750a9a5e6b4bc41c51abf8b768773acb0fbb
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 0, 38 passed; the diff only adds one it · mac - · 54e4b01aca1e1210d7be4ef10aea73b48d1df820
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` exit 0, 38 passed; the diff only adds one it · mac - · ec9e750a9a5e6b4bc41c51abf8b768773acb0fbb
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0; `pnpm typecheck` exit 0; ci-ok not awaited · mac - · 54e4b01aca1e1210d7be4ef10aea73b48d1df820
  - evidence: test-run pass · `pnpm typecheck` exit 0; `pnpm exec eslint test/contract/masking-send.test.ts` exit 0; ci-ok not awaited · mac - · ec9e750a9a5e6b4bc41c51abf8b768773acb0fbb

## Тесты

- `test/contract/masking-send.test.ts` — критерий 1 (extend: блок «what Session.send keeps as it is», `:256`; образец `:325`; `harness`, `:105`)

## Где в коде

- `src/main/agent/session/masking.ts` — `textOf` (`:198`, проверка NUL на `:201`), `maskedFile` (`:623`, оригинал при `null` на `:635`).
- `test/contract/masking-send.test.ts` — `KEY` (`:53`), `harness` (`:105`), блок `:256`, test UTF-16 и `data.bin` (`:325`, `:335`–`:336`).

## Итог

- Новый test `a binary file with a NUL byte goes as it is, though its ASCII part holds a key: no copy is written` в
  `test/contract/masking-send.test.ts:351-371`, в блоке «what Session.send keeps as it is on %s» (оба Vendor-а), сразу
  после test-а UTF-16. Два файла: `first.bin` — байт `0x00` и за ним ASCII `token=<ключ>\n`; `middle.bin` —
  `token=<ключ>\n`, байт `0x00`, `trailer\n`. В тексте для агента пути обоих файлов, ни одного пути под `copiesDir`, байты
  файлов не изменены. Один файл не держит все mutant-ы: NUL только первым пропускает `bytes[0] === 0`, NUL только в
  середине — `indexOf(0) > 0`; поэтому файлов два (после review, round 2).
- Mutant-ы на `masking.ts:201`, команда `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts`:
  S15-M1 (`if (bytes.includes(0)) return null` → `if (false) return null`) — exit 1; `bytes.indexOf(0) > 0` — exit 1;
  `bytes[0] === 0` — exit 1. Каждый раз красный только новый test, на claude и codex (2 failed). Без mutant-ов — exit 0,
  38 passed.
- Код верен и сейчас: правки в `src/main/agent/session/masking.ts` нет. Существующие test-ы не тронуты.
