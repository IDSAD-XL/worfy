# Code story — worfy-polish 324: Окно на Linked machine: «Open Health» под notice-ом Session ведёт на эту Machine

Kind: pr · Epic: worfy-polish · Ticket: 324 · PR: - · Language: ru

## 1. Что было не так

В окне на Linked machine Session идёт на той Machine, и её notice говорит о той Machine. Ссылки «Open Health» и «Open Health check» под
notice-ом открывали Health этой Machine, где всё может быть исправно.

- Требование: [Что происходит](../issues/324-open-health-под-notice-session-в-окне-linked-machine.md#что-происходит)

## 2. Правило отделено от кнопки

Code: `src/renderer/settings/OpenHealthCheck.tsx:17-26` · key lines: 20, 23

```ts
export function HealthHere({ signIn = false, children }: { signIn?: boolean; children: ReactNode }) {
  const machine = windowMachine()
  const name = useMachineName(machine) ?? 'the Linked machine'
  if (machine === null) return children
  return (
    <span style={elsewhere} data-testid="health-elsewhere">
      {signIn ? `Check the gh sign-in on ${name}, in its Health check` : `Open Health check on ${name}`}
    </span>
  )
}
```

- Что делает: в окне на этой Machine отдаёт переданную кнопку как есть; в окне на Linked machine рисует вместо неё строку с именем.
- Почему здесь: Ticket просит взять правило из этого файла, а не писать второе, и не говорить о входе `gh` под другим notice-ом.
- Без него: в Transcript появилась бы вторая копия правила или слова о `gh` под notice-ом о hook-ах.
- Требование: [Что делаем](../issues/324-open-health-под-notice-session-в-окне-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: вид строки на экране не проверен.

## 3. Ссылки под notice-ами

Code: `src/renderer/session/Transcript.tsx:681-687` · key lines: 682

```ts
        {action !== undefined ? (
          <HealthHere>
            <button type="button" className="w-link w-tr__notice-link" data-testid="notice-open-health" onClick={openHealthCheck}>
              Open Health
            </button>
          </HealthHere>
        ) : null}
```

- Что делает: ставит правило вокруг «Open Health» под «Harness did not load»; так же обёрнута ссылка «Open Health check» в строке notice-а.
- Почему здесь: файл и оба места названы в Ticket-е.
- Без него: человек чинит hook-и на своей Machine, а не работают они на другой.
- Требование: [Что делаем](../issues/324-open-health-под-notice-session-в-окне-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: notice без заголовка с `open-health` ссылки не получает, как и раньше; такого notice-а main не создаёт.

## 4. Что держит test

Code: `test/unit/session-view.test.tsx:1817-1821` · key lines: 1817, 1821

```ts
      expect(within(notice).queryAllByRole('button').map((button) => button.textContent)).toEqual(buttons)
      // Before this Machine's link state names it.
      expect(within(notice).getByTestId('health-elsewhere').textContent).toBe('Open Health check on the Linked machine')
      act(() => acceptLinkState({ revision: 1, linked: [{ id: 'machine-mini', name: 'Mini' }] } as never))
      expect(within(notice).getByTestId('health-elsewhere').textContent).toBe('Open Health check on Mini')
```

- Что делает: для обоих notice-ов проверяет, что ссылки нет, а строка называет Machine, до ответа link и после него.
- Почему здесь: Ticket просит test на обе ссылки; окно на этой Machine держат два прежних test-а рядом.
- Без него: ссылка вернулась бы в окно на Linked machine незаметно.
- Требование: [Готово, когда](../issues/324-open-health-под-notice-session-в-окне-linked-machine.md#готово-когда)
- Риски и пробелы test-ов: двух настоящих Machine в test-е нет, окно задано адресом.

## 5. Что сознательно не меняли

Боковая панель, Command palette, toast-ы о Harness и Open у пункта Assistant открывают Health этой Machine и дальше: их данные всегда
этой Machine. Слова о входе `gh` в трёх местах Ticket-а 321 прежние.

## 6. Как проверено

- `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx --repeats 9` — exit 0.
- Test-ы пользователей этих модулей и проверок исходников, 56 файлов — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0.
- 11 mutant-ов — каждый exit 1.
- gate fast не запускался: полный run делает CI.

## Проверить себя

### 1. Почему под notice-ом Codex Session без GH_TOKEN строка не говорит о входе `gh`?
Ответ: слова под notice-ами общие, без `signIn`; причину уже называет сам notice, и строка верна под любым из них.
Строки: `src/renderer/settings/OpenHealthCheck.tsx:17-26`

### 2. Что изменилось в окне на этой Machine?
Ответ: ничего; `HealthHere` возвращает переданную кнопку без обёртки.
Строки: `src/renderer/settings/OpenHealthCheck.tsx:20`
