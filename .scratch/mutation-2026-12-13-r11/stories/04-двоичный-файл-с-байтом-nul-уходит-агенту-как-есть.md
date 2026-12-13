# Code story — mutation-2026-12-13-r11 04: двоичный файл с байтом NUL уходит агенту как есть

Kind: pr · Epic: mutation-2026-12-13-r11 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

Masking заменяет секреты placeholder-ами до отправки агенту, в том числе в приложенных файлах: текстовый файл с
секретом уходит агенту маскированной копией в UTF-8. Двоичный файл должен уходить как есть, и признак двоичного файла —
байт NUL. Mutation testing нашёл выживший mutant S15-M1: проверку NUL можно убрать, и ни один test не краснеет. Test
UTF-16 строил свой `data.bin` так, что detector в нём ничего не находил, и оригинал уходил и с mutant-ом.

- Требование: [Что происходит](../issues/04-двоичный-файл-с-байтом-nul-уходит-агенту-как-есть.md#что-происходит)

## 2. Проверка NUL, которую держит новый test

Code: `src/main/agent/session/masking.ts:198-207` · key lines: 201

```ts
function textOf(bytes: Buffer): string | null {
  const utf16 = utf16Of(bytes)
  if (utf16 !== null) return new TextDecoder(utf16).decode(bytes)
  if (bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return bytes.toString('latin1')
  }
}
```

- Что делает: файл без BOM UTF-16 и с байтом NUL — не текст, `textOf` отдаёт `null`. Код не менялся: новый test на нём
  зелёный.
- Почему здесь: Ticket называет строку 201 местом выжившего mutant-а S15-M1.
- Без него: двоичный файл читается как UTF-8 или Latin-1, ASCII-ключ внутри него маскируется, и агент получает
  испорченную копию в UTF-8 вместо PDF или zip.
- Требование: [Что происходит](../issues/04-двоичный-файл-с-байтом-nul-уходит-агенту-как-есть.md#что-происходит)
- Риски и пробелы test-ов: файл больше 4 MB проверяет отдельная функция `startIsText` по первым 64 KB; новый test её не
  касается.

## 3. Новый test

Code: `test/contract/masking-send.test.ts:351-365` · key lines: 357, 362, 363

```ts
  it('a binary file with a NUL byte goes as it is, though its ASCII part holds a key: no copy is written', async () => {
    const h = harness(vendor, SECRETS)
    const dir = join(scratch, 'outside')
    mkdirSync(dir, { recursive: true })
    // A PDF or a zip with a key in plain ASCII inside it: read as text and masked, it would reach the agent broken.
    const path = join(dir, 'data.bin')
    const bytes = Buffer.concat([Buffer.from([0x00]), Buffer.from(`token=${KEY}\n`)])
    writeFileSync(path, bytes)
    const file = { kind: 'file' as const, name: 'data.bin', path, size: statSync(path).size, copied: true }
    await h.turn(() => h.session.send('one file', [file]))
    const sent = h.sent()[0]!
    expect(sent).toContain(path)
    expect(sent).not.toContain(h.copiesDir)
    expect(readFileSync(path).equals(bytes)).toBe(true)
  })
```

- Что делает: прикладывает файл из байта `0x00` и ASCII-строки с ключом, отправляет сообщение через настоящий driver
  каждого Vendor-а на его fake и проверяет, что агент получил путь самого файла, а не копию под `copiesDir`.
- Почему здесь: Ticket просит test в блоке «what Session.send keeps as it is on %s», рядом с test-ом UTF-16, с хелпером
  `harness` и ключом `KEY`.
- Без него: mutant S15-M1 и любое ослабление проверки NUL проходят незамеченными.
- Требование: [Готово, когда, п. 1](../issues/04-двоичный-файл-с-байтом-nul-уходит-агенту-как-есть.md#готово-когда)
- Риски и пробелы test-ов: NUL стоит первым байтом; файл, где NUL только в середине, отдельно не проверен — его держит
  test UTF-16 без BOM.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/contract/masking-send.test.ts` — exit 0, 38 passed.
- Mutant S15-M1 (`if (bytes.includes(0)) return null` → `if (false) return null`): та же команда — exit 1, красный
  только новый test, на claude и codex.
- Mutant `bytes.indexOf(0) > 0` (NUL в первом байте не считается): та же команда — exit 1, красный только новый test.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему старый test с `data.bin` в UTF-16LE не ловил mutant, а новый ловит?
   Ответ: в UTF-16LE ключ перемежается байтами NUL, detector его не находит, текст не меняется и уходит оригинал; в
   новом файле ключ — сплошной ASCII, detector его находит, и с mutant-ом агенту ушла бы копия.
   Строки: `test/contract/masking-send.test.ts:357`, `src/main/agent/session/masking.ts:201`
2. Что получил бы агент, если проверку NUL убрать?
   Ответ: маскированную копию двоичного файла, прочитанного как текст и записанного в UTF-8, то есть испорченный файл.
   Строки: `src/main/agent/session/masking.ts:201-206`
