# Code story — worfy-polish 278: Замок e2e: gate full одного PR берёт его общей командой, два правила замка проверены test-ами

Kind: pr · Epic: worfy-polish · Ticket: 278 · PR: - · Language: ru

## 1. Что было не так

Блок «gate full одного PR» брал замок e2e своим циклом в shell: старый замок он удалял только по возрасту, не глядя, жив ли
держатель, и двое ждущих могли удалить замок друг у друга. У общей команды `e2e-lock.cjs run` два правила не держал ни один test.

- Требование: [Что происходит](../issues/278-замок-e2e-цикл-gate-full-и-два-непроверенных-правила.md#что-происходит)

## 2. Блок зовёт общую команду

Code: `harness/skills/epic-wave/step-4-land-run-and-set.md:77-79` · key lines: 78

```bash
(cd <PR worktree> && export GATE_SCOPE=all && if [ -n "$L" ]; then
  node "${CLAUDE_PLUGIN_ROOT}/lib/e2e-lock.cjs" run "$L" --pr <N> -- node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" full   # no PR (the fresh base): without --pr <N>
else node "${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs" full; fi </dev/null); echo "EXIT=$?"
```

- Что делает: запускает gate под замком через `e2e-lock.cjs run`; без замка в Profile-е запускает gate сам.
- Почему здесь: ticket называет этот файл и требует, чтобы своего цикла с `mkdir` и `rmdir` в skill-е не было.
- Без него: остаётся второй замок с другими правилами: удаление по возрасту и без takeover token-а.
- Требование: [Готово, когда](../issues/278-замок-e2e-цикл-gate-full-и-два-непроверенных-правила.md#готово-когда)
- Риски и пробелы test-ов: блок выполняется в `wave-gate.test.sh` под bash и zsh со stub-ом вместо gate; настоящий gate full под ним не запускался.

## 3. Замок называет PR

Code: `harness/lib/e2e-lock.cjs:451-455` · key lines: 451

```js
    const holder = pr === undefined ? { what: "e2e" } : { prs: [pr], what: "gate-full" }
    if (!(await lock(dir, { ...e2eTimings(), wait }, "the e2e lock", holder))) {
        process.stdout.write(`e2e: deferred to gate full: ${command.join(" ")} (the e2e lock ${dir} is still held after ${wait} s)\n`)
        return DEFERRED
    }
```

- Что делает: с `--pr <N>` пишет в `holder.json` номер PR и `gate-full`, как `wave-gate`.
- Почему здесь: прежний блок писал эти поля сам, а `src/main/workflow/stages.ts` читает из них, чей gate идёт.
- Без него: Canvas вместо `gate running` показывал бы `gate busy`: замок взят, а PR неизвестен.
- Требование: [Что происходит](../issues/278-замок-e2e-цикл-gate-full-и-два-непроверенных-правила.md#что-происходит)
- Риски и пробелы test-ов: для gate на свежей базе PR нет, и `--pr` не пишут: worfy покажет занятый замок без PR.

## 4. Строка ожидания повторяется

Code: `harness/lib/e2e-lock.cjs:168-171` · key lines: 168

```js
        if (told === -Infinity || Date.now() - told >= t.tell * 1000) {
            say(`waiting for ${what} ${dir}`)
            told = Date.now()
        }
```

- Что делает: пишет строку ожидания сразу и потом каждые 10 минут.
- Почему здесь: прежний блок печатал строку на каждом круге: фоновая команда, молчащая час, останавливает run Autopilot-а.
- Без него: долгое ожидание чужого gate full молчало бы.
- Требование: [Что происходит](../issues/278-замок-e2e-цикл-gate-full-и-два-непроверенных-правила.md#что-происходит)
- Риски и пробелы test-ов: сам предел в час test не проверяет; повтор проверен с шагом 0.2 с. Строка повторяется и у `wave-gate`, и у `gate-failures rerun`.

## 5. Убитый runner, живая команда

Code: `test/contract/e2e-lock.test.ts:151-155` · key lines: 151, 153

```ts
    writeFileSync(holderFile(w), JSON.stringify({ ...holderOf(w), pid: NO_PID }))
    const late = await job(w, 'late', { wait: 0.5 }).done
    expect(late.status).toBe(75)
    expect(has(w, 'late.started')).toBe(false)
    expect(holderPid(w)).toBe(NO_PID)
```

- Что делает: подменяет в `holder.json` pid runner-а на несуществующий и ждёт отказа второму ждущему, пока команда идёт.
- Почему здесь: настоящий SIGKILL на Windows завершил бы и команду: libuv держит детей node в job object, и случай не построить.
- Без него: mutant без записи pid команды остаётся зелёным.
- Требование: [Готово, когда](../issues/278-замок-e2e-цикл-gate-full-и-два-непроверенных-правила.md#готово-когда)
- Риски и пробелы test-ов: внуки команды не видны замку: об этом говорит комментарий `shortcut:` у `deadHolder`.

## 6. Второй взгляд под token-ом

Code: `harness/lib/e2e-lock.cjs:258-265` · key lines: 264

```js
        if (found.text === undefined) {
            if (mtimeOf(dir) !== found.mtime) return true
        } else {
            let got = null
            try {
                got = fs.readFileSync(path.join(dir, HOLDER), "utf8")
            } catch {}
            if (got !== found.text) return true
```

- Что делает: под takeover token-ом сверяет `holder.json` с тем, что ждущий прочёл сначала; код не менялся, перед ним появилась точка остановки `dead`.
- Почему здесь: точка `old` стоит только на пути старого замка, а путь мёртвого держателя её не проходил.
- Без него: ждущий удалил бы замок, который другой только что взял.
- Требование: [Готово, когда](../issues/278-замок-e2e-цикл-gate-full-и-два-непроверенных-правила.md#готово-когда)
- Риски и пробелы test-ов: точка остановки работает только с `WAVE_GATE_PID_SYNC`, вне test-ов она ничего не делает.

## 7. Что сознательно не меняли

- Замок основной ветки (`main.lock`) по-прежнему берут блоки skill-ов: ticket про замок e2e.
- Heartbeat общей команды не сверяет держателя перед `touch`, как делал старый цикл: мёртвого держателя теперь видно по pid.

## 8. Как проверено

- `e2e-lock.test.ts` с `--repeats 9`, `wave-gate*.test.sh`, `gate-queue.test.sh`, `skill-blocks*.test.sh` — exit 0.
- 6 mutant-ов (без pid команды, без каждого из двух вторых взглядов, без `--pr` в команде и в блоке, без повтора строки) — красные.
- Gate fast не запускался: полный прогон делает CI.

## Проверить себя

1. Почему test подменяет pid в `holder.json`, а не убивает runner?
   - Ответ: на Windows команда закончилась бы вместе с runner-ом, и замок отдали бы по праву.
   - Строки: `test/contract/e2e-lock.test.ts:151-155`
2. Два ждущих нашли один и тот же замок мёртвого держателя. Что мешает второму удалить замок первого?
   - Ответ: под token-ом он читает `holder.json` ещё раз, видит другой текст и возвращается ждать.
   - Строки: `harness/lib/e2e-lock.cjs:258-265`
