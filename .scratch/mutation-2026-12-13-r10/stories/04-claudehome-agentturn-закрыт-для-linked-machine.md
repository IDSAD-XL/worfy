# Code story — mutation-2026-12-13-r10 04: `claudeHome.agentTurn` закрыт для Linked machine

Kind: pr · Epic: mutation-2026-12-13-r10 · Ticket: 04 · PR: - · Language: ru

## 1. Что было не так

IPC-канал `claudeHome.agentTurn` отдаёт ход Session как готовую модель для вида Sequence. Его метка доступа `'local'`
закрывает канал для Linked machine (другой Machine, связанной с этой через Link). Mutation testing нашёл выживший
mutant S13-M2: метка `'local'` → `'project', 'read'` открывает канал Linked machine с доступом на чтение, и ни один
test не краснеет. Test отказа `local`-каналов в `test/contract/link-access.test.ts` перечисляет другие каналы.

- Требование: [Что происходит](../issues/04-claudehome-agentturn-закрыт-для-linked-machine.md#что-происходит)

## 2. Метка, которую охраняет test

Code: `src/shared/ipc/claude-home.ts:553-558` · key lines: 557

```ts
export const claudeHomeAgentTurn = invokeChannel(
  'claudeHome.agentTurn',
  z.object({ projectRoot: absolutePath, sessionId: sessionIdSchema, turn: turnQuestionSchema }),
  agentTurnAnswerSchema,
  'local',
)
```

- Что делает: строка 557 помечает канал `local` — его зовут только окна этой Machine; адаптер Link отвечает на вызов
  Linked machine «`<channel>: not open to Linked machines`». Код не менялся: новый test на нём зелёный.
- Почему здесь: Ticket называет эту строку местом mutant-а S13-M2. Комментарий над каналом (`:547`–`:552`) записывает
  причину: spec Epic-а worfy-agent-turn не включил Sequence Linked machine, размер ответа длинного хода по link не
  измерен; ход Session Codex читает короткий `codex app-server`.
- Без него: Machine стартует `codex app-server` по запросу другой Machine и шлёт по link целые модели хода.
- Требование: [Что происходит](../issues/04-claudehome-agentturn-закрыт-для-linked-machine.md#что-происходит)
- Риски и пробелы test-ов: соседние каналы `claudeHome.watchAgentTurn` и `claudeHome.unwatchAgentTurn` тоже `local`,
  но своего test-а отказа не получили; Ticket их не просит.

## 3. Новый test

Code: `test/contract/link-access.test.ts:519-532` · key lines: 523, 524, 528

```ts
  it('refuses claudeHome.agentTurn at read-only and full access: B reads no turn and starts no `codex app-server` for A (worfy-agent-turn leaves the Sequence of a Linked machine out)', async () => {
    const transcriptPath = vi.spyOn(claudeHome, 'transcriptPath')
    try {
      const input = { projectRoot: repo, sessionId: '77777777-7777-4777-8777-777777777777', turn: { at: 0 } }
      for (const level of ['read', 'all'] as const) {
        setAccess(level)
        expect(await callB('claudeHome.agentTurn', input), level).toEqual(notOpen('claudeHome.agentTurn'))
      }
      // The refusal comes before the handler: it never looked for the Session's transcript.
      expect(transcriptPath).not.toHaveBeenCalled()
    } finally {
      transcriptPath.mockRestore()
    }
  })
```

- Что делает: Machine A зовёт канал на Machine B с правильным входом (путь Project-а B, валидный id Session, ход
  `{ at: 0 }`) при доступе `read` и `all` и ждёт отказ «not open to Linked machines». Spy на `transcriptPath`
  показывает, что handler не начинал искать transcript: отказ стоит до чтения файлов.
- Почему здесь: Ticket просит новый test рядом с test-ом `local`-каналов в этом файле и называет оба пункта проверки.
  Вход валидный, чтобы отказ не пришёл от схемы входа вместо метки доступа.
- Без него: mutant S13-M2 и mutant `'project', 'write'` проходят незамеченными.
- Требование: [Что делаем](../issues/04-claudehome-agentturn-закрыт-для-linked-machine.md#что-делаем)
- Риски и пробелы test-ов: mutant `'local'` → `'desktop'` выживает (exit 0), но для Linked machine он эквивалентен:
  `desktop`-каналы закрыты для неё тем же текстом.

## 4. Как проверено

- Без mutant-а: `node scripts/vitest-electron.mjs test/contract/link-access.test.ts` — exit 0, 27 passed, 1 skipped.
- Mutant S13-M2 (`'local',` → `'project', 'read',`): та же команда — exit 1, красный только новый test, на уровне
  `read` ответ `ok: true`.
- Mutant `'local',` → `'project', 'write',`: та же команда — exit 1, красный только новый test: на уровне `read`
  приходит отказ только-чтения, а не «not open».
- Mutant `'local',` → `'desktop',`: та же команда — exit 0, выживает (эквивалентен для Linked machine).
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Зачем test проверяет оба уровня доступа, `read` и `all`, а не только `all`?
   Ответ: канал с меткой `project, read` открыт уже на уровне `read`, а с меткой `project, write` на уровне `read`
   отвечает другим отказом; проверка обоих уровней ловит оба сдвига метки.
   Строки: `test/contract/link-access.test.ts:523-524`
2. Что показывает spy на `transcriptPath`, чего не показывает сравнение ответа?
   Ответ: что отказ пришёл до handler-а, то есть Machine B не читала файлы Session и не стартовала `codex app-server`.
   Строки: `test/contract/link-access.test.ts:520`, `test/contract/link-access.test.ts:528`
