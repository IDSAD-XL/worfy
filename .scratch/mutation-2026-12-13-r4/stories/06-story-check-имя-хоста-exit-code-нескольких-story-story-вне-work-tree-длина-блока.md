# Code story — mutation-2026-12-13-r4 06: story-check: имя хоста, exit code нескольких story, story вне work tree, длина блока

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 06 · PR: - · Language: ru

## 1. Что было не так

Скрипт Harness `harness/bin/story-check` сверяет Code story с кодом head PR. Четыре его правила не держал ни один
test: имя машины в тексте story, exit code при нескольких story в одном вызове, отказ на вершине main для story вне
work tree и блок кода длиннее своего диапазона строк. Mutation testing оставил четыре mutant-а живыми (H7, M11, M12,
M13). PR добавляет только test-ы; код скрипта не меняется.

- Требование: [Что происходит](../issues/06-story-check-имя-хоста-exit-code-нескольких-story-story-вне-work-tree-длина-блока.md#что-происходит)

## 2. Имя этой машины в story — личные данные

Code: `harness/bin/tests/story-check.test.sh:157-163` · key lines: 159, 162

```sh
# The name of this machine (the stand-in FAKE_HOSTNAME) is personal data too: the script passes the host
# name to the privacy rules, and the PR of the story would carry the author's machine.
printf '\nBuilt on %s before the review.\n' "$FAKE_HOSTNAME" >>"$R/$EN"
run "$EN"
check "the host name of this machine in the story: exit code 2, the rule host named, the name never printed whole" \
    "$([ "$rc" = 2 ] && line_has "$EN:" "personal data (host)" && ! grep -qF "$FAKE_HOSTNAME" "$T/out" "$T/err" && echo 0 || echo 1)"
g checkout -q -- "$EN"
```

- Что делает: дописывает в story строку со stand-in именем хоста, которое test подставляет вместо `os.hostname()`
  через `fixtures/fake-hostname.cjs`, и ждёт exit 2, правило `host` и отсутствие имени целиком в выводе.
- Почему здесь: Ticket называет раздел 3 и случай «personal data in the story» образцом; почему имя хоста считается
  личными данными, записано в шапке `story-check` («the host name of this machine»).
- Без него: mutant H7 (из `privacyOptions` убрано `hostname`, `story-check:709`) зелёный, и имя машины автора уходит
  в PR со story.
- Требование: [Что делаем, пункт 1](../issues/06-story-check-имя-хоста-exit-code-нескольких-story-story-вне-work-tree-длина-блока.md#что-делаем)
- Риски и пробелы test-ов: проверено только имя без точки; полное имя с доменом (`hostNeedles` в `lib/privacy.cjs`)
  этот test не подаёт.

## 3. Худший exit code из нескольких story

Code: `harness/bin/tests/story-check.test.sh:165-171` · key lines: 168, 170

```sh
# Several stories in one run: the exit code is the worst of them, so a green story after a red one
# does not bring it back to 0.
cp "$FIX/bad-fragment.md" "$R/$EN"
run "$EN" "$RU"
check "a red story, then a green one, in one run: exit code 2, the red story's problem and the green one's ok" \
    "$([ "$rc" = 2 ] && line_has "$EN:2: " "src/cart.ts:10-17" && line_has "$RU: ok" && echo 0 || echo 1)"
g checkout -q -- "$EN"
```

- Что делает: один вызов, красная story первой, зелёная второй; ждёт exit 2 и строки обеих.
- Почему здесь: Ticket называет раздел 3; прежний test двух story (раздел 2) брал две зелёные.
- Без него: mutant M11 (условие на `story-check:724` без `result.code > code`) зелёный: зелёная story после красной
  сбрасывает exit code в 0, и красная проходит.
- Требование: [Что делаем, пункт 2](../issues/06-story-check-имя-хоста-exit-code-нескольких-story-story-вне-work-tree-длина-блока.md#что-делаем)
- Риски и пробелы test-ов: порядок «зелёная, потом красная» и смесь с exit 1 отдельно не проверены.

## 4. Блок длиннее своего диапазона

Code: `harness/bin/tests/story-check.test.sh:173-184` · key lines: 177, 178, 183

```sh
# A block longer than its range: lines 3-4 quoted, three lines in the block, the first two of them the
# code's. The extra line is a problem, not ignored.
{
    sed -n 1,35p "$FIX/pr-en.md"
    printf 'Code: `src/cart.ts:3-4` · key lines: 3\n\n```ts\n'
    sed -n 3,5p "$FIX/repo/src/cart.ts"
    sed -n '42,$p' "$FIX/pr-en.md"
} >"$R/$EN"
run "$EN"
check "a block of 3 lines for the range 3-4, the first two matching: exit code 2, the lengths named" \
    "$([ "$rc" = 2 ] && line_has "$EN:3: " "src/cart.ts:3-4" "the block has 3 lines, the range 2" && echo 0 || echo 1)"
g checkout -q -- "$EN"
```

- Что делает: заменяет фрагмент шага 3 fixture-story диапазоном `src/cart.ts:3-4` и блоком из строк 3–5 этого файла;
  первые две строки блока совпадают с кодом, третья лишняя. Ждёт exit 2 и обе длины в тексте проблемы.
- Почему здесь: Ticket называет раздел 3 и именно диапазон 3–4 с блоком из трёх строк.
- Без него: mutant M13 (цикл `compare` только до `want.length`, `story-check:506`) зелёный: лишние строки блока не
  замечаются.
- Требование: [Что делаем, пункт 4](../issues/06-story-check-имя-хоста-exit-code-нескольких-story-story-вне-work-tree-длина-блока.md#что-делаем)
- Риски и пробелы test-ов: test берёт строки `pr-en.md` по номерам (1–35 и с 42); правка fixture сдвинет их.

## 5. Story вне work tree на вершине main

Code: `harness/bin/tests/story-check.test.sh:378-383` · key lines: 381, 383

```sh
# A story outside the work tree of the code (--repo, the Silent mode) is refused there too: it is never
# checked against the main branch instead of the PR's head.
TIPL="$T/loose-tip"; mkdir -p "$TIPL"; cp "$FIX/pr-en.md" "$TIPL/story.md"
run --repo "$R" "$TIPL/story.md"
check "a story outside the work tree (--repo), HEAD detached on the tip of main: exit code 1, refused" \
    "$([ "$rc" = 1 ] && has "$T/err" "tip of the main branch (main)" && echo 0 || echo 1)"
```

- Что делает: в разделе 8, пока HEAD detached на вершине main, проверяет story из папки вне репозитория через
  `--repo` и ждёт отказ с exit 1.
- Почему здесь: Ticket называет раздел 8; HEAD там уже стоит на вершине main, и test раздела 9 с `--repo` берёт ту
  же форму вызова.
- Без него: mutant M12 (`(inHead || !inside)` → `inHead`, `story-check:616`) зелёный: story сверяется с main, а не с
  head PR (с mutant-ом exit 2 — фрагменты не совпадают с main).
- Требование: [Что делаем, пункт 3](../issues/06-story-check-имя-хоста-exit-code-нескольких-story-story-вне-work-tree-длина-блока.md#что-делаем)
- Риски и пробелы test-ов: вершина `upstream/main` для story вне work tree отдельно не проверена.

## 6. Как проверено

- `bash harness/bin/tests/story-check.test.sh` — exit 0 без mutant-ов (passed 64, failed 0).
- С каждым mutant-ом отдельно (H7, M11, M12, M13) — exit 1, красный ровно один новый случай.
- `pnpm lint` — exit 0, `pnpm typecheck` — exit 0.

## Проверить себя

1. Почему story вне work tree отказывается на вершине main, даже когда HEAD её не содержит?
   - Ответ: для story внутри work tree отсутствие в HEAD значит «свежая ветка, story ещё не закоммичена», и её код —
     working tree. Story вне work tree в HEAD не бывает никогда, так что для неё вершина main — всегда main, а не PR.
   - Строки: `harness/bin/story-check:615`, `harness/bin/story-check:616`
2. Почему test длины блока делает первые две строки блока совпадающими с кодом?
   - Ответ: иначе сравнение упало бы на строке 3 или 4 как на «line differs» и при mutant-е тоже; совпадение первых
     двух оставляет единственной проблемой лишнюю третью строку.
   - Строки: `harness/bin/story-check:506`, `harness/bin/story-check:509`
