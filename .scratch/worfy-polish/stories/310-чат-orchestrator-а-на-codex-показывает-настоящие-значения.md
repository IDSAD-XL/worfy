# Code story — worfy-polish 310: Чат Orchestrator-а на Codex показывает настоящие значения вместо placeholder-ов

Kind: pr · Epic: worfy-polish · Ticket: 310 · PR: - · Language: ru

## 1. Что было не так

Чат просит настоящие значения по ключу «Vendor и id Session». У Orchestrator-а Vendor в этом файле был `null`, и дальше
`null` читался как `claude`. На Codex таблицы под таким ключом нет, и в чате стоял `‹API_KEY_1›`.

- Требование: [Что происходит](../issues/310-чат-orchestrator-а-на-codex-показывает-настоящие-значения.md#что-происходит)

## 2. Vendor Orchestrator-а берётся как у любой Session

Code: `src/renderer/session/SessionView.tsx:321-327` · key lines: 322, 325, 327

```tsx
  const savedVendor = typeof savedNode?.data.vendor === 'string' ? savedNode.data.vendor : UNNAMED_VENDOR
  const vendor = view?.vendor ?? savedVendor
  // The Vendor of the conversation the chat shows (claudeSessionId). An Orchestrator that starts on another Vendor shows
  // the one its Node still names, of the Vendor saved with it, until the new one has an id.
  const conversationVendor = orchestratorNode && claudeSessionId !== sessionId ? savedVendor : vendor
  // «orch» is the Orchestrator's alone (worfy-daily ticket 24); any other Session answers by its Vendor's name, «claude» or «codex».
  const assistantLabel = orchestrator !== undefined || orchestratorNode ? 'orch' : vendorLabel(vendor, 'agent')
```

- Что делает: берёт Vendor из view, иначе из данных Node. Отдельно считает Vendor разговора, который чат показывает сейчас. Подпись «orch» решается по тому, что это Orchestrator, а не по пустому Vendor-у.
- Почему здесь: Ticket называет `savedVendor`, `vendor` и `maskedVendor` этого файла. Подпись «orch» он просит оставить как есть.
- Без него: таблица ищется под `claude`. Из того же `null` на Codex стоял «Fork from here», Sequence ждал ход Claude Code, а Effort не показывал уровень по умолчанию.
- Требование: [Готово, когда](../issues/310-чат-orchestrator-а-на-codex-показывает-настоящие-значения.md#готово-когда)
- Риски и пробелы test-ов: настоящий Codex не проверялся. Для Session Node Vendor разговора всегда равен Vendor-у Session.

## 3. Таблица спрашивается по Vendor-у показанного разговора

Code: `src/renderer/session/SessionView.tsx:393-393` · key lines: 393

```tsx
  const masking = claudeSessionId === null || !isVendorId(conversationVendor) ? null : { vendor: conversationVendor, id: claudeSessionId }
```

- Что делает: строит ключ таблицы из Vendor-а разговора и его id.
- Почему здесь: пара должна быть из одного места: пока Orchestrator стартует на другом Vendor-е, id ещё прежний, он из Node.
- Без него: после перехода Project-а с Claude Code на Codex прежний чат на время старта показывал бы placeholder-ы.
- Требование: [Что происходит](../issues/310-чат-orchestrator-а-на-codex-показывает-настоящие-значения.md#что-происходит)
- Риски и пробелы test-ов: смена Vendor-а проверена на подставленных ответах main, не на настоящей Session.

## 4. Что сознательно не меняли

- Остальные файлы `src/renderer/session/`: Vendor там уже берётся из view, данных Node или истории.
- Поведение на Claude Code: прежние test-ы чата и Fork Orchestrator-а зелёные без правки ожиданий.

## 5. Как проверено

- `node scripts/vitest-electron.mjs test/unit/masking-session-views.test.tsx test/unit/session-fork.test.tsx --repeats 9` — exit 0. На прежнем коде 4 новых test-а красные.
- 6 mutant-ов — каждый exit 1.
- `pnpm lint` и `pnpm typecheck` — exit 0. gate fast не запускался: полный run — CI.

## Проверить себя

### 1. Зачем два Vendor-а, а не один?
Ответ: один — чей агент работает сейчас, второй — чей разговор показан. При старте на другом Vendor-е они разные: id ещё прежний, из Node.
Строки: `src/renderer/session/SessionView.tsx:321-327`

### 2. Что стало бы с подписью «orch», если бы она и дальше зависела от Vendor-а?
Ответ: Vendor у Orchestrator-а больше не пустой, и ответы подписывались бы «codex» или «claude». Поэтому подпись смотрит, Orchestrator ли это.
Строки: `src/renderer/session/SessionView.tsx:321-327`
