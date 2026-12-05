# Code story — worfy-polish 215: `kill -f` в trap-е gate full (skill epic-wave) и в test-ах wave-gate: тот же риск, что в polish 197

Kind: pr · Epic: worfy-polish · Ticket: 215 · PR: - · Language: ru

## 1. Что было не так

PR #2682 убрал `kill -f` из `scripts/e3-sandbox.sh`: в Git for Windows он, если цель жива через 200 ms после сигнала,
обходит процессы Windows по номеру родителя, записанному при старте, и шлёт SIGKILL каждому лидеру группы MSYS на
пути. Windows отдаёт номер завершённого процесса новому, поэтому обход задевает процессы других test-ов — самая
вероятная причина кода 2304 в polish 197. Тот же вызов оставался в trap-е gate full skill-а epic-wave (его запускают
Session-ы на ПК владельца) и в уборке процессов test-ов wave-gate.

- Требование: [Что происходит](../issues/215-kill-f-в-trap-е-gate-full-и-test-ах-wave-gate.md#что-происходит)

## 2. Trap gate full снимает heartbeat через `kill -KILL`

Code: `harness/skills/epic-wave/step-4-land-run-and-set.md:116-116` · key lines: 116

```bash
  trap 'if [ -e /proc/$HB/winpid ]; then { c=; for f in /proc/[0-9]*/ppid; do read -r p 2>/dev/null <"$f" && [ "$p" = "$HB" ] && { f=${f%/ppid}; c="$c ${f#/proc/}"; }; done; kill -KILL $HB 2>/dev/null; [ -n "$c" ] && kill -KILL $c 2>/dev/null; w=0; while [ $w -lt 20 ] && kill -0 $HB 2>/dev/null; do w=$((w + 1)); sleep 0.1; done; kill -0 $HB || wait $HB; } 2>/dev/null; else kill -STOP $HB 2>/dev/null; w=0; while [ $w -lt 200 ] && ps -o stat= -p $HB 2>/dev/null | grep -qv T; do w=$((w + 1)); sleep 0.01; done; pkill -P $HB 2>/dev/null; e=0; w=0; while [ $e -lt 3 ] && [ $w -lt 40 ]; do sleep 0.05; w=$((w + 1)); k=; for p in $(ps -A -o pid=,ppid=,stat= | awk -v h=$HB "BEGIN { while ((getline l) > 0) if (split(l, f) == 3 && f[2] == h && f[3] ~ /^[^Z]/) print f[1] }"); do kill $p 2>/dev/null; k=1; done; if [ -n "$k" ]; then e=0; else e=$((e + 1)); fi; done; kill -KILL $HB 2>/dev/null; kill -CONT $HB 2>/dev/null; wait $HB 2>/dev/null; fi; grep -q "\"pid\":$$," "$L/holder.json" 2>/dev/null && rm -f "$L/holder.json"; rmdir "$L" 2>/dev/null' EXIT   # Git Bash: no STOP, the wait is bounded; elsewhere pkill once ps shows it stopped, then kill its children until 3 passes find none but zombies; only our holder.json
```

- Что делает: в Git Bash снимает heartbeat и его детей (`sleep`, `touch`) через `kill -KILL` по MSYS pid, ждёт heartbeat
  не дольше 2 s и зовёт `wait`, только когда его нет. Раньше дети шли через `/usr/bin/kill -f -9`, а heartbeat — ещё раз
  через него после 1 s. Ветка macOS и Linux не менялась.
- Почему здесь: Ticket называет этот файл и требует `kill -KILL` по MSYS pid, как в `scripts/e3-sandbox.sh` после #2682.
- Без него: обход `kill -f` на ПК владельца может убить лидеров групп процессов чужих Session-ов и test-ов.
- Требование: [Что строить](../issues/215-kill-f-в-trap-е-gate-full-и-test-ах-wave-gate.md#что-строить)
- Риски и пробелы test-ов: резервного снятия heartbeat-а через Windows больше нет; глухим к сигналам он становился только
  после `kill -STOP`, которого в Git Bash нет. Ветку Git Bash выполняет только job Windows.

## 3. Stub gate кончает wave-gate через `Win32_Process.Terminate`

Code: `harness/bin/tests/wave-gate-world.sh:59-63` · key lines: 61, 62

```bash
if [ -f "$GATE_DIR/kill$n" ]; then
  if [ -s "${STAND_IN_PARENTS:-}" ]; then
    code=$((128 + $(kill -l "$(cat "$GATE_DIR/kill$n")")))
    powershell.exe -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter 'ProcessId=$(tail -n 1 "$STAND_IN_PARENTS")' | Invoke-CimMethod -MethodName Terminate -Arguments @{ Reason = [uint32]$code }" >/dev/null 2>&1
  else kill -"$(cat "$GATE_DIR/kill$n")" "$PPID"; fi
```

- Что делает: на Windows кончает node.exe самого wave-gate (его номер Windows пишет stand-in gate) через
  `TerminateProcess` одного этого процесса, с кодом выхода `128 + номер сигнала` — 137 для KILL, как давал `kill -f -W`.
  На Mac и Linux `$STAND_IN_PARENTS` пуст, и stub шлёт сигнал `$PPID`, как раньше.
- Почему здесь: третий пункт «Что строить» — оставить `kill -f -W` только если без него test не воспроизводит случай.
  Он воспроизводится: wave-gate убит без своих обработчиков. `kill -KILL` по MSYS pid не подходит — обёртка MSYS,
  сделавшая `exec` node.exe, на сигнал идёт тем же обходом (`dosig`).
- Без него: в stub-е остаётся обход `kill -f`, который через чужой номер родителя доходит до процессов других test-ов.
- Требование: [Что строить](../issues/215-kill-f-в-trap-е-gate-full-и-test-ах-wave-gate.md#что-строить)
- Риски и пробелы test-ов: не проверено на Mac; если PowerShell или CIM откажет, wave-gate не будет убит и case
  (`wave-gate-merge.test.sh` ждёт 137) покраснеет в job-е Windows, а не зависнет. Цена — запуск PowerShell на каждый из
  трёх случаев с `kill<n>`.

## 4. Test ищет `kill -f` во всех написаниях

Code: `harness/bin/tests/wave-gate-heartbeat.test.sh:73-94` · key lines: 73, 77, 87, 88, 92

```bash
KILL_F='(^|[^[:alnum:]_])kill([[:space:]][^;|&]*)?[[:space:]](-[A-Za-z]*f[A-Za-z]*|--force)([[:space:]]|$)'
# commands_of <file>…: the lines that are not comments, as <file>:<line>: <text>; of a .md file only those in its
# ```bash blocks.
commands_of() {
    awk '/^[[:space:]]*#/ && !(FILENAME ~ /\.md$/ && !inb) { next }
         FILENAME ~ /\.md$/ { if ($0 ~ /^```bash/) { inb = 1; next } if ($0 ~ /^```/) { inb = 0; next } if (!inb) next }
         { print FILENAME ":" FNR ": " $0 }' "$@"
}
# The spellings KILL_F must find, and commands it must leave alone; @K@ stands for kill, so the scan of this file
# below does not find these lines.
KF_FOUND=('/usr/bin/@K@ -f -9 $c' '@K@ -s KILL -f "$p"' '/usr/bin/@K@ --force -9 "$p"' '@K@ -9 -fW 12'
    '/usr/bin/@K@ -f -W -"$(cat "$GATE_DIR/kill$n")" 4242' "[ -n \"\$c\" ] && /usr/bin/@K@ -f -9 \$HB; sleep 0.1")
KF_OTHER=('@K@ -KILL $c' '@K@ -0 "$p" 2>/dev/null' '@K@ -s KILL "$p"' 'p@K@ -P "$HB"' '@K@ -KILL "$p"; [ -f "$lock" ] || true'
    '@K@ -9 "$p" && rm -f "$f"' '@K@_f -f' 'wave-gate-lock-@K@ed.test.sh:12: echo KILL >"$GATE_DIR/kill1"')
kf_missed=; for s in "${KF_FOUND[@]}"; do [[ "${s//@K@/kill}" =~ $KILL_F ]] || kf_missed="$kf_missed [${s//@K@/kill}]"; done
kf_wrong=; for s in "${KF_OTHER[@]}"; do [[ "${s//@K@/kill}" =~ $KILL_F ]] && kf_wrong="$kf_wrong [${s//@K@/kill}]"; done
# The words of the checks below name no forced kill the way a command would: the scan reads this file too.
[ -z "$kf_missed$kf_wrong" ] && ok "KILL_F finds the forced kill in each of its spellings, and no other kill" \
    || bad "KILL_F missed:$kf_missed; found where it should not:$kf_wrong"
kf_left="$(commands_of "$HARNESS"/skills/epic-wave/*.md "$HERE"/wave-gate*.sh | grep -E "$KILL_F")"
[ -z "$kf_left" ] && ok "no forced kill in the bash blocks of skill epic-wave or in the wave-gate test files" \
    || bad "a forced kill (KILL_F) in skill epic-wave or the wave-gate test files: [$kf_left]"
```

- Что делает: `KILL_F` — тот же образец, что `KILL_F` в `test/contract/e3-sandbox.test.ts`, в виде ERE. Test проверяет его
  на образцах (`-f`, `--force`, `-s KILL -f`, `-fW` найдены; `kill -KILL`, `pkill`, `kill -9 … && rm -f` — нет) и
  ищет его в командах bash-блоков skill-а epic-wave и файлов `wave-gate*.sh`; комментарии не считаются.
- Почему здесь: Ticket требует, чтобы проверка текста ловила все написания, и называет `KILL_F` образцом. Поведение
  `kill -f` на Mac не видно, поэтому проверка текстовая.
- Без него: `kill -f` можно вернуть в trap или в уборку test-ов, и test на Mac этого не заметит.
- Требование: [Готово, когда](../issues/215-kill-f-в-trap-е-gate-full-и-test-ах-wave-gate.md#готово-когда)
- Риски и пробелы test-ов: `kill` через переменную или под другим именем образец не найдёт. Строки-образцы пишут `@K@`
  вместо имени команды: скан читает и сам этот файл.

## 5. Как проверено

- `bash harness/bin/tests/wave-gate-heartbeat.test.sh` — сначала на старом коде `passed 25, failed 2`, потом exit 0
  (`passed 27`).
- `bash harness/bin/tests/wave-gate.test.sh`, `wave-gate-lock.test.sh`, `wave-gate-lock-killed.test.sh`,
  `wave-gate-merge.test.sh`, `wave-gate-screen.test.sh`, `epic-wave-ship-ticket.test.sh`, `plugin-neutral.test.sh`,
  `gh-override.test.sh` — exit 0 на macOS.
- Mutant-ы, все красные: `kill -f -9 $c` обратно в trap skill-а, `--force` в `run_each`, `kill -s KILL -f` в `finish`,
  `KILL_F` без `--force`.
- `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему stub gate на Windows не может просто послать `kill -KILL` по MSYS pid wave-gate?
   - Ответ: wave-gate — node.exe, запущенный через `exec` из обёртки MSYS; сигнал такой обёртке runtime превращает в тот
     же обход дерева процессов (`dosig`), что и `kill -f`. `Win32_Process.Terminate` кончает один процесс.
   - Строки: `harness/bin/tests/wave-gate-world.sh:61-62`
2. Почему в trap-е gate full больше нет второго снятия heartbeat-а через Windows после 1 s?
   - Ответ: оно было для heartbeat-а, глухого к сигналам после `kill -STOP`; в ветке Git Bash `kill -STOP` нет, а через
     Windows идёт обход, задевающий чужие процессы.
   - Строки: `harness/skills/epic-wave/step-4-land-run-and-set.md:116`

## 6. Что нашёл review и что осталось

> VERIFIED
>
> Medium review, two lenses (correctness, windows). No high or med findings.
>
> Noted (low, no fix required):
> - `harness/bin/tests/wave-gate-heartbeat.test.sh:73` — the `KILL_F` text check needs a space right after `kill`, so `kill.exe -f` slips past it (a mutant with `/usr/bin/kill.exe -f` in `wave-gate-world.sh:62` survived). The pattern in `test/contract/e3-sandbox.test.ts:1322` catches that form. No such spelling exists in `harness/` or `scripts/` today.
>
> Checked:
> - Mac and Linux behaviour is unchanged: the `else` branch of the trap in the skill matches the old text byte for byte; `finish`, `run_each` and `stop_tree` outside Git Bash already used `kill -KILL`; `$STAND_IN_PARENTS` is filled only by the node stand-in, which is wired only `on_windows` (`wave-gate-world.sh:168`).
> - The Git Bash branch of the trap is valid bash; its wait is bounded (20 × 0.1 s) and `wait $HB` runs only after `kill -0` shows the heartbeat gone, so the trap cannot hang.
> - The PowerShell call in `wave-gate-world.sh:62` terminates exactly one process, by the Windows pid of wave-gate (the stand-in's `process.ppid`; wave-gate starts the stand-in via `process.execPath` without a shell), with exit code 137 as `wave-gate-merge.test.sh:18` expects. The argument has no `/` or `"`, so MSYS path conversion leaves it alone. A failing or missing PowerShell makes the case red, not hung. Measured CIM call times fit the 300 s per-file limit on Windows; no timeout raised.
> - `git grep` over `harness`, `scripts`, `test`, `src`: `kill -f` remains only in comments and test patterns.
> - macOS runs on fbf59ffdc: `wave-gate-heartbeat.test.sh` 27/0, `wave-gate.test.sh` 80/0, `wave-gate-lock.test.sh` 27/0, `wave-gate-merge.test.sh` 60/0, `wave-gate-lock-killed.test.sh` 5/0, `wave-gate-screen.test.sh` 25/0 — all exit 0; `scripts/vitest-electron.mjs` on harness-plugin, ticket-trail and e3-sandbox — 155 tests, exit 0.
> - Mutation testing: restoring `kill -f -9 $HB` in the trap — red; removing `kill -KILL $HB` from the Git Bash branch — red; `kill.exe -f` in the stub — survived (the low finding above).
>
> Not run by the reviewers: the Git Bash and PowerShell branches execute only on Windows. This is a Harness-script PR: the merge waits for the Windows CI jobs (harness-scripts 1/2, 2/2) green on this head.
>
> Review depth: medium — rules.md default for a Harness-script ticket
> Review tokens: 223585

Code: `harness/bin/tests/wave-gate-heartbeat.test.sh:73-73` · key lines: 73

```sh
KILL_F='(^|[^[:alnum:]_])kill([[:space:]][^;|&]*)?[[:space:]](-[A-Za-z]*f[A-Za-z]*|--force)([[:space:]]|$)'
```

Code: `test/contract/e3-sandbox.test.ts:1322-1322` · key lines: 1322

```ts
const KILL_F = /\bkill\b[^;|&\n]*\s(-[A-Za-z]*f[A-Za-z]*|--force)(?=\s|$)/
```
