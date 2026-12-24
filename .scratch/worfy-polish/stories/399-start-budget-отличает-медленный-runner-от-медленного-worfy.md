# Code story — worfy-polish 399: E2e «Auberge-sized Project is interactive» отличает медленный runner от медленного worfy

Kind: pr · Epic: worfy-polish · Ticket: 399 · PR: - · Language: ru

## 1. Что было не так

Test старта большого Project-а упал дважды на одном runner-е Windows. Весь job там шёл вдвое дольше обычного, а test сравнивал старт worfy с числом для обычной машины и не мог сказать, что из двух медленно.

- Требование: [Что происходит](../issues/399-start-budget-отличает-медленный-runner-от-медленного-worfy.md#что-происходит)

## 2. Скорость машины меряется окном без worfy

Code: `test/e2e/probe-start.ts:15-23` · key lines: 21, 22

```ts
export function probeStart(userData: string): number | null {
  mkdirSync(userData)
  const electron = createRequire(import.meta.url)('electron') as string
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const from = performance.now()
  const run = spawnSync(electron, [join(import.meta.dirname, 'probe-window.mjs'), userData], { env, stdio: 'ignore', timeout: ms(10_000) })
  return run.status === 0 ? Math.round(performance.now() - from) : null
}
```

- Что делает: запускает Electron с маленьким приложением `probe-window.mjs` (скрытое окно, всегда один и тот же рисунок) и возвращает время всего процесса; при сбое — `null`.
- Почему здесь: ticket просит меру, которая не зависит от кода worfy, рядом с тремя стартами. Пустое окно почти не росло на медленных машинах, поэтому страница рисует.
- Без него: сравнивать старт worfy не с чем, кроме числа для обычной машины.
- Требование: [Что делаем](../issues/399-start-budget-отличает-медленный-runner-от-медленного-worfy.md#что-делаем)
- Риски и пробелы test-ов: само окно проверяет только job e2e в CI, unit test-а на него нет.

## 3. Во сколько раз машина медленнее обычной

Code: `test/e2e/start-budget.ts:54-60` · key lines: 57, 59

```ts
export function machineOf(probes: readonly (number | null)[], platform: string): Machine | null {
  const usualMs = RUNNER_PROBE.usualMs[platform]
  const sorted = probes.filter((probe) => probe !== null).sort((a, b) => a - b)
  if (usualMs === undefined || sorted.length === 0 || sorted.length < probes.length) return null
  const probeMs = sorted[Math.floor(sorted.length / 2)]!
  return { probeMs, times: probeMs / usualMs }
}
```

- Что делает: берёт медиану трёх запусков и делит на записанное обычное время системы.
- Почему здесь: `test/e2e/start-budget.ts` назван в ticket-е; правило должно быть чистой функцией, проверенной на записанных числах.
- Без него: один случайный медленный запуск решал бы за весь runner.
- Требование: [Что делаем](../issues/399-start-budget-отличает-медленный-runner-от-медленного-worfy.md#что-делаем)
- Риски и пробелы test-ов: для macOS числа нет, там ответ всегда `null` и пределы прежние.

## 4. Пределы идут за машиной

Code: `test/e2e/start-budget.ts:71-76` · key lines: 73, 74

```ts
export function startLimits(machine: Machine | null): { referenceMs: number; ceilingMs: number } {
  const times = machine?.times ?? 1
  const slow = isSlow(times) ? times : 1
  const reference = isSlow(times) ? times : Math.min(1, times)
  return { referenceMs: Math.round(REFERENCE_LIMIT_MS * reference), ceilingMs: Math.round(RUNNER_START_CAP_MS * slow) }
}
```

- Что делает: на runner-е медленнее обычного в 1.5 раза и больше оба предела растут во столько же раз; на обычном не меняются; на быстром предел старта с одним Ticket-ом уменьшается.
- Почему здесь: ticket требует, чтобы медленная машина не была красной, медленный worfy был, а пределы обычного runner-а не росли.
- Без него: медленный runner снова красный, а worfy, ставший вдвое медленнее, на быстром runner-е проходит.
- Требование: [Готово, когда](../issues/399-start-budget-отличает-медленный-runner-от-медленного-worfy.md#готово-когда)
- Риски и пробелы test-ов: на самом медленном runner-е probe window не запускался; test берёт вместо него время старта Electron без окна из того же job-а.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/e2e-start-budget.test.ts test/unit/e2e-gh-stub.test.ts --repeats 9` — exit 0; 16 mutant-ов правила красные.
- `pnpm typecheck`, `pnpm lint` — exit 0. Обычное время измерено на 8 runner-ах Windows.

## 6. Что сознательно не меняли

Проверка 5 × старт с одним Ticket-ом, пределы 2500 и 7300 ms обычного runner-а, поведение вне GitHub Actions. Карантина и повтора job-а нет.

## Проверить себя

### 1. Почему на обычном, но чуть более медленном runner-е предел не растёт?
Ответ: Ticket запрещает поднимать пределы обычного runner-а, поэтому множитель включается только с 1.5.
Строки: `test/e2e/start-budget.ts:73-74`
### 2. Что будет с пределами, если probe window не запустился?
Ответ: Машина не судится, пределы остаются прежними.
Строки: `test/e2e/start-budget.ts:57-57`
