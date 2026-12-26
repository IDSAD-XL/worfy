# Code story — worfy-polish 497: Auto-approval: четвёртый режим All отвечает «да» на каждый запрос разрешения

Kind: pr · Epic: worfy-polish · Ticket: 497 · PR: - · Language: ru

## 1. Что было не так

Off, Shadow и On действуют только в Session без человека. В обычной Session каждый запрос разрешения ждал карточки, а владелец попросил режим, который разрешает всё.

- Требование: [Что происходит и что делаем](../issues/497-auto-approval-approves-everything.md#что-происходит-и-что-делаем)

## 2. Один ответ на gate

Code: `src/main/agent/permissions.ts:171-188` · key lines: 172, 174, 187

```ts
  readonly approveAll = (request: PermissionAsk): string | null => {
    if (request.choice === true || request.signal.aborted) return null
    const allow = request.options.find((option) => option.kind === 'allow')
    if (allow === undefined || !this.allApproved()) return null
    const { agent } = request
    this.emit({
      type: 'auto_approval',
      mode: 'all',
      outcome: 'allow',
      rule: APPROVE_ALL_RULE,
      tool: request.toolName,
      ...approvedCall(request),
      ...(typeof agent === 'string' && agent !== UNKNOWN_AGENT ? { agent } : {}),
      ...(request.toolUseId === null || request.toolUseId === '' ? {} : { toolUseId: request.toolUseId }),
      ...(request.productWrite === undefined ? {} : { productWrite: request.productWrite }),
    })
    return allow.id
  }
```

- Что делает: отвечает вариантом `allow` самого запроса и сообщает об этом событием. Выбор (`choice`) и отозванный запрос пропускает.
- Почему здесь: Amendment ADR-0098 называет это место: через gate Session-а идёт каждый запрос обоих Vendor-ов.
- Без него: в ручной Session открывается карточка, а hard deny политики действует и в All.
- Требование: [Что происходит и что делаем](../issues/497-auto-approval-approves-everything.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: новый вопрос-выбор, который забудут пометить `choice`, получит «да».

## 3. Откуда Session знает режим

Code: `src/main/agent/session.ts:967-974` · key lines: 969, 972

```ts
  private allApproved(): boolean {
    try {
      return this.launch.approval?.mode() === 'all' || this.approvesAll?.(this.cwd) === true
    } catch (error) {
      console.warn(`[agent] Session ${this.current}: could not read the Auto-approval mode, the request is answered as at Off`, error)
      return false
    }
  }
```

- Что делает: читает режим run-а и режим Project-а своей папки при каждом запросе. Ошибка чтения значит Off.
- Почему здесь: ticket требует читать режим при каждом запросе и при ошибке отвечать как в Off.
- Без него: Session продолжает разрешать после выключения All или падает на ошибке чтения.
- Требование: [Что происходит и что делаем](../issues/497-auto-approval-approves-everything.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: режим не кешируется; папка вне всех Project-ов никогда не All.

## 4. Session без человека

Code: `src/main/vendors/claude/session.ts:449-459` · key lines: 455, 456

```ts
function liveCanUseTool(opts: SessionStart, folders: ToolUseFolders | undefined, integrations: () => IntegrationServers): CanUseToolHandler {
  const unattended = unattendedCanUseTool(opts.refused, opts.approval, folders, createParker(opts.permissions))
  const attended = claudeCanUseTool(opts.permissions, integrations)
  return (toolName, input, options) => {
    if (toolName === PROFILE_PROPOSE_CALL) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    if (!opts.unattended) return attended(toolName, input, options)
    const approved = opts.permissions.approveAll?.(permissionAsk(toolName, input, options, integrations())) ?? null
    if (approved !== null) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    return unattended(toolName, input, options)
  }
}
```

- Что делает: в Session без человека спрашивает gate раньше, чем политику или отказ. В ручной это делает `ask()`.
- Почему здесь: ticket говорит: Approval policy в All не решает. Файл назван в ticket-е.
- Без него: Run и Schedule отвечают в All как в On.
- Требование: [Что происходит и что делаем](../issues/497-auto-approval-approves-everything.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: вопрос и план идут дальше, как в On; Codex делает то же в своём driver-е.

## 5. Настройка на диске

Code: `src/main/settings/store.ts:124-132` · key lines: 128, 129

```ts
function modesOf(entries: Readonly<Record<string, unknown>>): Record<string, Exclude<AutoApprovalMode, 'off'>> | undefined {
  const kept: Record<string, Exclude<AutoApprovalMode, 'off'>> = {}
  for (const [projectId, mode] of Object.entries(entries)) {
    if (!autoApprovalProjectIdSchema.safeParse(projectId).success) continue
    const known = autoApprovalModeSchema.safeParse(mode)
    if (known.success && known.data !== 'off') kept[projectId] = known.data
  }
  return Object.keys(kept).length === 0 ? undefined : kept
}
```

- Что делает: оставляет известные режимы, а незнакомый отбрасывает вместе с одной его записью.
- Почему здесь: ticket просит проверить, что старая версия не теряет остальных настроек; прежний код отбрасывал так же.
- Без него: режим `all` не сохранился бы.
- Требование: [Что происходит и что делаем](../issues/497-auto-approval-approves-everything.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: прежняя сборка не запускалась, её поведение проверено на незнакомом режиме.

## 6. Одно подтверждение

Code: `src/renderer/session/composer/Modes.tsx:120-126` · key lines: 121, 125

```ts
  const chooseAuto = (mode: AutoApprovalMode): void => {
    if (mode !== 'all') return auto.choose(mode)
    if (auto.busy) return
    // The question takes the focus, and that closes the menu (theme/kit/Menu.tsx). A menu closed here, the focus still in
    // it, would give it to the button after the question took it: off Cancel, behind the window.
    setAsking(true)
  }
```

- Что делает: All открывает вопрос и ничего не пишет; остальные режимы пишутся сразу.
- Почему здесь: ticket требует одно подтверждение при включении и ни одного при выходе из All.
- Без него: режим включается одним случайным нажатием.
- Требование: [Что происходит и что делаем](../issues/497-auto-approval-approves-everything.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: если закрыть меню отсюда, фокус уходит с Cancel на кнопку Modes; это держит test.

## 7. След в transcript-е

Code: `src/renderer/session/store.ts:572-576` · key lines: 573, 575

```ts
      case 'auto_approval': {
        const approved = withApproval(log.approved, event)
        const next = approved === log.approved || approved === undefined ? log : { ...log, approved }
        return event.productWrite === undefined ? next : { ...next, ...append(next, event, isHeld(sessionId)) }
      }
```

- Что делает: id разрешённого вызова уходит рядом с лентой событий, а не в неё. В ленту попадает только запись Product Session вне её папки.
- Почему здесь: reviewer показал, что волна Subagent-ов вытесняла начало чата из 5000 событий.
- Без него: 26 Subagent-ов по 200 вызовов выталкивают первые сообщения чата.
- Требование: [Что происходит и что делаем](../issues/497-auto-approval-approves-everything.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: отметка живёт только в открытом окне; хранилища для неё нет, это решение review.

## 8. Что сознательно не меняли

- Отказ hook-а, merge только через `land`, правила политики в On, вопрос Card-а, список Always allow.
- Поля в Profile нет: агент не должен включать All сам.

- Требование: [Что происходит и что делаем](../issues/497-auto-approval-approves-everything.md#что-происходит-и-что-делаем)

## 9. Как проверено

- 340 test-файлов изменённых модулей и того, что их вызывает: exit 0. Изменённые test-файлы с `--repeats 9`: exit 0.
- Typecheck четырёх tsconfig, eslint изменённых файлов, `check-feature-docs`, `check-personal`: exit 0.
- Mutant-ы: 33 в первом раунде и 24 после review, все красные.
- Меню, вопрос, строка в чате Product Session и удержанный Enter проверены в headless Chromium в двух темах.
- Не запускались e2e, Electron, настоящие Claude Code и Codex, Windows, gate fast.

## Проверить себя

### 1. Почему ответ живёт в gate Session-а, а не в Approval policy?
Ответ: политику спрашивают только в Session без человека. Через gate идёт каждый запрос, и там же видно, что запрос — выбор, а не разрешение.
Строки: `src/main/agent/permissions.ts:171-188`

### 2. Что ответит Session, если режим не прочитался?
Ответ: как в Off. Ошибка попадает в лог, и запрос идёт обычным путём.
Строки: `src/main/agent/session.ts:967-974`

### 3. Что в All происходит с планом в Session без человека?
Ответ: gate не отвечает на выбор, и план получает тот же ответ, что в On.
Строки: `src/main/vendors/claude/session.ts:449-459`
