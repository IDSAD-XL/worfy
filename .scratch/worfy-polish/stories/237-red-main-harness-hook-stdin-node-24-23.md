# Code story — worfy-polish 237: Красный `main`: `harness-hook-stdin` на Node 24.23.0 — `session-start.mjs` без stdin завершается по сигналу

Kind: pr · Epic: worfy-polish · Ticket: 237 · PR: - · Language: ru

## 1. Что было не так

На runner-е macOS с Node 24.23.0 два test-а `test/contract/harness-hook-stdin.test.ts` — stdin `ignore` и stdin,
открытый только на запись, — получали от `session-start.mjs` закрытие без exit code. Локально на Node 24.23.0 hook
выходит с кодом 134 (SIGABRT) и строкой `Assertion failed: (fd > STDERR_FILENO), function uv__close`. В обоих
случаях `process.stdin` — `fs.ReadStream`. На 24.23.0 его `destroy()` закрывает сам дескриптор 0, следующий
`spawnSync` hook-а получает 0 под свой pipe, и libuv падает, закрывая его.

- Требование: [Что происходит](../issues/237-red-main-harness-hook-stdin-node-24-23.md#что-происходит)

## 2. Файловый stdin — на паузу, pipe — destroy

Code: `harness/hooks/hook-stdin.mjs:57-63` · key lines: 62, 63

```js
            // An open pipe would keep the process alive after the hook has decided: a pipe or socket is
            // destroyed, which leaves descriptor 0 itself open (libuv never closes 0–2). A file stdin
            // (/dev/null when stdin is `ignore`, a file open for writing only) is only paused: since Node
            // 24.23.0 destroying it closes descriptor 0, the next spawnSync gets 0 for one of its pipes, and
            // libuv aborts the hook (SIGABRT, "Assertion failed: (fd > STDERR_FILENO)").
            if (stdin instanceof fs.ReadStream) stdin.pause()
            else stdin.destroy()
```

- Что делает: когда reader решил, что ввод получен (конец, ошибка или нет первого байта вовремя), файловый stdin
  только ставится на паузу, а pipe или socket, как раньше, уничтожается. Дескриптор 0 остаётся открытым в обоих
  случаях.
- Почему здесь: тикет называет `harness/hooks/hook-stdin.mjs` в «Где в коде»; это общий reader hook-ов
  `session-start.mjs`, `gh-token-env.mjs`, `stage-lines.mjs` и `stop.mjs`, так что правка одна на всех.
- Без него: на Node 24.23.0 любой hook этого reader-а, который после чтения запускает процесс, падает по SIGABRT,
  когда у него нет stdin или stdin нечитаем.
- Требование: [Что строить, пункт 2](../issues/237-red-main-harness-hook-stdin-node-24-23.md#что-строить)
- Риски и пробелы test-ов: mutant «всегда `pause()`» выживает — на Node 24 приостановленный pipe тоже не держит
  процесс, и test-ы этого не отличают. Ветка `destroy()` для pipe оставлена как была: на Windows `pause()` на pipe
  не проверялся. На Windows test-ы с файловым stdin идут в CI, локально не запускались.

## 3. Что сознательно не меняли

- `test/contract/harness-hook-stdin.test.ts` — без изменений: два его test-а и есть красный test до правки.
- `.github/workflows/ci.yml` и `.nvmrc` — `node-version: 24` остаётся плавающей: причина в нашем коде, пункт 3
  тикета (закрепить версию) не понадобился.
- `session-start.mjs` и остальные hook-и — правка только в общем reader-е.

## 4. Как проверено

- `node scripts/vitest-electron.mjs test/contract/harness-hook-stdin.test.ts` с Node 24.23.0 в PATH: до правки
  exit 1, красные `:231` и `:246` (`expected null to be +0`), как в CI; после — exit 0, 18 test-ов.
- Шесть test-файлов модуля (`harness-hook-stdin`, `harness-codex-hooks`, `harness-node-only`,
  `harness-guarantees`, `codex-parity`, `harness-migrate-renamed-hooks`) — exit 0, 101 test, на 24.23.0 и 24.19.0.
- `bash harness/hooks/tests/session-hooks.test.sh` и `gh-token-env.test.sh` — exit 0.
- Mutant-ы на 24.23.0: условие обращено — красные 2 test-а; безусловный `destroy()` (прежний код) — красные 2
  test-а; «всегда `pause()`» — выжил (см. шаг 2).
- `pnpm typecheck` — exit 0, `pnpm lint` — exit 0.

## Проверить себя

1. Почему падение — SIGABRT в `spawnSync`, а не ошибка чтения stdin?
   Ответ: `destroy()` файлового stdin на Node 24.23.0 закрывает дескриптор 0, `spawnSync` получает 0 под свой pipe,
   и libuv, закрывая его, падает на проверке, что дескриптор больше 2.
   Строки: `harness/hooks/hook-stdin.mjs:59-61`
2. Почему pipe по-прежнему уничтожается, и почему это не закрывает дескриптор 0?
   Ответ: открытый pipe держал бы процесс живым после решения hook-а; libuv для stream-handle дескрипторы 0–2 не
   закрывает.
   Строки: `harness/hooks/hook-stdin.mjs:57-58`

## 5. Что нашёл review и что осталось

> VERIFIED
>
> Review of #2875 (worfy-polish/237, red-main fix), head 4a1eb1899f474fb4c373994ad5803f6ff53b0484, by the Orchestrator (one code file, 11 lines).
>
> - harness/hooks/hook-stdin.mjs:57-63 — the reader of the hooks no longer destroys a file stdin (fs.ReadStream: /dev/null when stdin is `ignore`, a write-only file); it pauses it. A pipe or socket is still destroyed, as before. Cause shown by the implementer on the official Node 24.23.0: destroying a file stdin closes descriptor 0, the next spawnSync takes 0 for a pipe and libuv aborts (exit 134, SIGABRT); on 24.19.0 descriptor 0 stays open.
> - The failing tests (test/contract/harness-hook-stdin.test.ts:231, :246) are unchanged: red on 24.23.0 before the fix, green after; 6 hook test files (101 tests) green on 24.23.0 and on 24.19.0.
> - A FIFO stdin is a socket-like stream in Node (not fs.ReadStream), so it keeps the destroy path.
>
> Low: the mutant "pause always" survives (a paused pipe does not hold the process on Node 24); destroy for pipes is kept because pause on a Windows pipe is not checked — acceptable.
>
> r2 delta: the ticket reference in the Harness comment removed (plugin-neutral.test.sh exit 0, 38 passed; harness-hook-stdin 18 tests exit 0 on Node 24.23.0).
>
> Review depth: medium — ticket header (Orchestrator's own review: one file under 20 lines)
> Review tokens: not measured

Code: `harness/hooks/hook-stdin.mjs:57-63` · key lines: 57

```mjs
            // An open pipe would keep the process alive after the hook has decided: a pipe or socket is
            // destroyed, which leaves descriptor 0 itself open (libuv never closes 0–2). A file stdin
            // (/dev/null when stdin is `ignore`, a file open for writing only) is only paused: since Node
            // 24.23.0 destroying it closes descriptor 0, the next spawnSync gets 0 for one of its pipes, and
            // libuv aborts the hook (SIGABRT, "Assertion failed: (fd > STDERR_FILENO)").
            if (stdin instanceof fs.ReadStream) stdin.pause()
            else stdin.destroy()
```

Code: `test/contract/harness-hook-stdin.test.ts:231-231` · key lines: 231

```ts
  it('session-start.mjs takes an ignored stdin for no input, at once', async () => {
```
