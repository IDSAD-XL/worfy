# Code story — worfy-polish 374: Edit profile: правки не теряются от нажатия мимо, а список MCP servers показывает серверы по умолчанию

Kind: pr · Epic: worfy-polish · Ticket: 374 · PR: - · Language: ru

## 1. Что было не так

Нажатие мимо «Edit profile», Esc и Cancel закрывали форму вместе с набранным, а ответ Build в Team reviewer закрывал её вместе с Project settings. Поле «MCP servers» у Profile-а без списка было пустым, и вписанное имя заменяло серверы по умолчанию.

- Требование: [Что происходит](../issues/374-edit-profile-правки-и-серверы-по-умолчанию.md#что-происходит)

## 2. Закрытие с несохранёнными правками

Code: `src/renderer/projects/EditProfile.tsx:232-237` · key lines: 234, 236

```tsx
  const close = (): void => {
    if (saving || moving) return
    if (!edited) return onClose()
    if (!asking) askedFrom.current = document.activeElement
    setAsking(!asking)
  }
```

- Что делает: без правок закрывает окно; с правками показывает вопрос, а при открытом вопросе убирает его.
- Почему здесь: через эту функцию идут и Esc, и Cancel; нажатие мимо окна отключено отдельно, `closeOnBackdrop={!edited}`. Файл назван в «Где в коде».
- Без него: Esc и Cancel выбрасывали бы набранное сразу.
- Требование: [Что делаем](../issues/374-edit-profile-правки-и-серверы-по-умолчанию.md#что-делаем)
- Риски и пробелы test-ов: Esc при открытом вопросе возвращает к форме, а не закрывает: ticket говорит «спрашивают один раз» и поведения второго Esc не называет. Закрытие всего окна worfy правки не держит.

## 3. Что показывает поле MCP servers

Code: `src/renderer/projects/EditProfile.tsx:240-246` · key lines: 240, 244, 245

```tsx
  const servers = values[MCP_FIELD] ?? DEFAULT_MCP_SERVERS
  const missing = missingServers(servers)
  // The default list put back by hand is the absent one again; cleared, it is `[]`: no server, not the default.
  const editServers = (list: string[] | null): void => {
    const untouched = (read?.values[MCP_FIELD] ?? null) === null && JSON.stringify(list) === JSON.stringify(DEFAULT_MCP_SERVERS)
    edit({ [MCP_FIELD]: untouched ? null : list })
  }
```

- Что делает: поле без значения показывает серверы по умолчанию; тот же список, возвращённый руками, снова становится «не задано».
- Почему здесь: ticket требует показать список по умолчанию и не записывать его, пока поле не правили.
- Без него: вписанное имя заменяло бы список, и новые Session-ы остались бы без Canvas и поиска.
- Требование: [Что делаем](../issues/374-edit-profile-правки-и-серверы-по-умолчанию.md#что-делаем)
- Риски и пробелы test-ов: очищенное поле теперь сохраняется как `[]`, «ни одного сервера». Test проверяет, что форма отправила `null`; что `bin/profile-set` не пишет `null` в отсутствующее поле, держат его собственные test-ы.

## 4. Чего лишает список

Code: `src/renderer/projects/EditProfile.tsx:129-135` · key lines: 131, 133

```tsx
function missingServers(list: unknown): { names: string[]; text: string } | null {
  if (!Array.isArray(list)) return null
  const names = DEFAULT_MCP_SERVERS.filter((name) => !list.includes(name))
  if (names.length === 0) return null
  const lost = names.map((name) => (name === CANVAS_SERVER_NAME ? 'no Canvas tools' : 'no search of ADRs, lessons and Tickets'))
  return { names, text: `Without ${names.join(' and ')} new Sessions of this Project have ${lost.join(' and ')}.` }
}
```

- Что делает: называет серверы по умолчанию, которых в списке нет, и что с ними теряют новые Session-ы.
- Почему здесь: ticket просит строку и кнопку под полем; кнопка дописывает имена в поле, а пишет их только Save.
- Без него: записанный раньше список без Canvas выглядел бы обычным.
- Требование: [Что делаем](../issues/374-edit-profile-правки-и-серверы-по-умолчанию.md#что-делаем)
- Риски и пробелы test-ов: всё, что не `worfy-canvas`, описано как поиск: третий сервер по умолчанию потребует своего текста.

## 5. Ответ Build не закрывает форму

Code: `src/renderer/shell/ProjectSettings.tsx:433-439` · key lines: 435

```tsx
      <TeamReviewerSection projectId={project.id} machine={machine} readOnly={readOnly !== null} onBuilt={() => {
          // "Edit profile" may hold edits of its own, and it would close with this window.
          if (edited || editingProfile) return false
          onClose()
          return true
        }}
      />
```

- Что делает: оставляет Project settings открытым, если в нём есть правки или поверх открыт Edit profile.
- Почему здесь: review PR 3361: Build отвечает не сразу, и за это время человек открывает форму. Section берёт это решение в момент ответа, через ref.
- Без него: окно закрылось бы вместе с формой и набранным.
- Требование: [Что делаем](../issues/374-edit-profile-правки-и-серверы-по-умолчанию.md#что-делаем)
- Риски и пробелы test-ов: открытая форма без правок тоже держит окно: Project settings не знает, есть ли в ней правки.

## 6. Что сознательно не меняли

- «Review lenses», «Ticket lenses» и «Skills allowed»: у первых двух нет значения по умолчанию, под третьим написано, что незаданное поле значит все.

## 7. Как проверено

- `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx test/unit/project-settings-shell.test.tsx --repeats 9` — exit 0. 19 mutant-ов, все красные. `pnpm lint`, `pnpm typecheck` — exit 0. Путь фокуса пройден в headless Chromium на странице с выдуманными данными.

## Проверить себя

### 1. Почему второй Esc не закрывает форму?
Ответ: При открытом вопросе он убирает вопрос. Иначе два быстрых нажатия потеряли бы набранное.
Строки: `src/renderer/projects/EditProfile.tsx:232-237`

### 2. Что запишет Save, если дописать имя в поле, а потом вернуть его как было?
Ответ: Ничего для этого поля: список совпал со списком по умолчанию, и значение снова `null`.
Строки: `src/renderer/projects/EditProfile.tsx:240-246`
