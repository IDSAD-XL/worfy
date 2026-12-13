# Code story — mutation-2026-12-13-r8 01: wave-gate не сливает набор PR, если повтор gate не проверен

Kind: pr · Epic: mutation-2026-12-13-r8 · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

`wave-gate check` проверяет набор PR одним `gate full`; красный первый run повторяется. Test-ы проверяли повтор только
когда он green, а режимы stub gate «exit 3» и «nothing ran» отвечали так уже на первом run-е, и до повтора дело не
доходило. Mutant, который сводит две проверки повтора к одной `again.outcome !== "red"` с веткой green, выжил: набор с
красным первым run-ом и непроверенным повтором помечался green с flaky-тестами, и `merge` его сливал.

- Требование: [Что происходит](../issues/01-wave-gate-не-сливает-набор-если-повтор-gate-не-проверен.md#что-происходит)

## 2. Правило, которое охраняет новый test

Code: `harness/bin/wave-gate:515-522` · key lines: 517, 518

```js
    const first = await gateOn(ctx, N, "full")
    if (first.outcome !== "red") return finish(ctx, first.outcome)
    const again = await gateOn(ctx, N, "retry")
    if (again.outcome === "unverified") return finish(ctx, "unverified")
    if (again.outcome === "green") {
        st.flaky = failures(fs.readFileSync(first.log, "utf8"))
        return finish(ctx, "green")
    }
```

- Что делает: повтор «unverified» делает весь набор `unverified` (у `codeOf` это exit 3, и `merge` такой набор не
  сливает); только повтор green делает набор green и записывает провалы первого run-а в `st.flaky`. Код не менялся:
  новый test на нём зелёный.
- Почему здесь: Ticket называет эти строки местом выжившего mutant-а H1.
- Без него: PR, которые никто не проверил, сливаются как green с flaky-тестами.
- Требование: [Что происходит](../issues/01-wave-gate-не-сливает-набор-если-повтор-gate-не-проверен.md#что-происходит)
- Риски и пробелы test-ов: сочетание «первый run red, повтор nothing ran» отдельного test-а не имеет; Ticket его не
  просит, а оба ответа gate `gateOn` сводит к одному исходу `unverified`.

## 3. Новый режим stub gate

Code: `harness/bin/tests/wave-gate-world.sh:103-105` · key lines: 103

```bash
if [ -f "$GATE_DIR/redthen3" ]; then rm -f "$GATE_DIR/redthen3"; : >"$GATE_DIR/code3"
  echo "$red (full): test:e2e ($passed: lint test)" >&2; echo " FAIL  test/e2e/flaky.spec.ts > opens the window" >&2; exit 2; fi
if [ -f "$GATE_DIR/code3" ]; then echo "$unv: stub" >&2; exit 3; fi
```

- Что делает: первый run удаляет файл режима, создаёт `$GATE_DIR/code3` и отвечает red, как `redonce`; каждый
  следующий run попадает в существующий режим `code3` и отвечает exit 3 со строкой «not verified».
- Почему здесь: Ticket просит поставить режим перед проверкой `code3`: иначе созданный файл не нужен, а
  существующие режимы не меняются.
- Без него: ни один stub не даёт сочетания «red, потом exit 3».
- Требование: [Что делаем, п. 1](../issues/01-wave-gate-не-сливает-набор-если-повтор-gate-не-проверен.md#что-делаем)
- Риски и пробелы test-ов: режим общий для пяти файлов test-ов, которые читают `wave-gate-world.sh`; включается только
  файлом `redthen3`, остальные файлы его не создают.

## 4. Новый test

Code: `harness/bin/tests/wave-gate.test.sh:135-141` · key lines: 138, 141

```bash
new_world unv-retry 1:a.txt 2:b.txt
S="$W/state.json"; state "$S" null 1 2; touch "$GATE_DIR/redthen3"
"$WG" check "$S" >"$W/out" 2>&1; rc=$?
[ "$rc" -eq 3 ] && [ "$(q "$S" s.status)" = unverified ] && [ "$(gate_count)" = 2 ] \
    && ok "red then exit 3 on the repeat: status unverified, exit 3, 2 runs" || bad "red then exit 3: exit $rc status $(q "$S" s.status 2>&1) runs $(gate_count): $(tail -5 "$W/out")"
"$WG" merge "$S" >/dev/null 2>&1; rc=$?
[ "$rc" -ne 0 ] && [ ! -s "$GH_LOG" ] && ok "red then exit 3 on the repeat: merge refuses, no gh call" || bad "red then exit 3: merge exit $rc, gh: $(cat "$GH_LOG" 2>/dev/null)"
```

- Что делает: набор из двух PR, режим `redthen3`; `check` должен ответить exit 3 со статусом `unverified` ровно за два
  run-а gate, а `merge` — отказать и не вызвать `gh`.
- Почему здесь: Ticket просит test рядом с разделом «could not verify». Счёт run-ов равен двум: так ловится и mutant,
  который убирает только проверку `unverified`, — тогда повтор уходит в bisection и gate запускается третий раз.
- Без него: mutant H1 выживает.
- Требование: [Что делаем, п. 2](../issues/01-wave-gate-не-сливает-набор-если-повтор-gate-не-проверен.md#что-делаем)
- Риски и пробелы test-ов: на Windows test не запускался локально; это проверяет CI job Windows harness-scripts.

## 5. Как проверено

- Без mutant-а: `bash harness/bin/tests/wave-gate.test.sh` — exit 0, 82 passed, 0 failed.
- Mutant H1 (`:518`–`:519` → одна проверка `again.outcome !== "red"` с веткой green): та же команда — exit 1, красны
  обе новые проверки (status green, `gh pr merge` вызван).
- Mutant «убрана проверка `unverified` повтора» (`:518`): exit 1, gate запускался три раза.
- `wave-gate-merge`, `wave-gate-lock`, `wave-gate-lock-killed`, `wave-gate-screen` — exit 0; `pnpm typecheck` — exit 0;
  `pnpm lint` — exit 0.

## Проверить себя

1. Почему test требует ровно два run-а gate, если статус `unverified` уже проверен?
   Ответ: без проверки `unverified` повтора набор уходит в bisection, она тоже получает exit 3 и тоже заканчивается
   `unverified`; отличает такой код только третий run gate.
   Строки: `harness/bin/wave-gate:518`, `harness/bin/tests/wave-gate.test.sh:138`
2. Почему старый test «code3» не ловил mutant H1?
   Ответ: там stub отвечает exit 3 уже на первом run-е, `check` выходит на строке первого run-а, и до повтора с его
   проверками дело не доходит.
   Строки: `harness/bin/wave-gate:516`, `harness/bin/tests/wave-gate-world.sh:105`
