# Code story — worfy-polish 514: Кнопка настроек Assistant-а в его разделе

Kind: pr · Epic: worfy-polish · Ticket: 514 · PR: - · Language: ru

## 1. Что было не так

Из раздела Assistant-а в sidebar нельзя было попасть в его настройки: их искали в списке разделов Settings.

- Требование: [Что происходит и что делаем](../issues/514-кнопка-настроек-в-разделе-assistant.md#что-происходит-и-что-делаем)

## 2. Шестерёнка в строке состояния

Code: `src/renderer/assistant/AssistantPanel.tsx:543-545` · key lines: 544

```tsx
      <Tooltip label="Assistant settings">
        <Button variant="icon" className="w-asst-status__settings" icon={<GearIcon size={16} />} aria-label="Assistant settings" onClick={() => openSettings('AssistantSection')} />
      </Tooltip>
```

- Что делает: открывает окно Settings сразу на разделе Assistant.
- Почему здесь: строка состояния стоит над всеми вкладками и видна при выключенном Assistant-е, а включают его как раз в настройках.
- Без него: до настроек Assistant-а — три шага через общее окно.
- Требование: [Что происходит и что делаем](../issues/514-кнопка-настроек-в-разделе-assistant.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: имя раздела — строка; переименуют файл `AssistantSection.tsx` — кнопка откроет Settings на первом разделе. `test/unit/assistant-panel.test.tsx`, «stands over the tab».

## 3. Один рисунок на два места

Code: `src/renderer/shell/Sidebar.tsx:281-285` · key lines: 283

```tsx
          <Tooltip label={`Settings (${label(SHORTCUTS.settings)})`} side="right">
            <button type="button" className="w-sidebar__rail-button" aria-label="Settings" onClick={() => openSettings()}>
              <GearIcon size={18} />
            </button>
          </Tooltip>
```

- Что делает: кнопка Settings в rail рисует ту же шестерёнку, что и раздел Assistant-а, из `src/renderer/theme/GearIcon.tsx`.
- Почему здесь: рисунок раньше был константой этого файла; размер теперь передаёт тот, кто рисует.
- Без него: у шестерёнки было бы две копии, и правка одной не доходила бы до другой.
- Требование: [Что происходит и что делаем](../issues/514-кнопка-настроек-в-разделе-assistant.md#что-происходит-и-что-делаем)
- Риски и пробелы test-ов: сам рисунок test-ы не сверяют, контур перенесён без изменений.

## 4. Как проверено

- `test/unit/assistant-panel.test.tsx`: пять случаев, четыре вкладки и выключенный Assistant; без кнопки красные.
- Screenshot раздела шириной 224 и 180 px в обеих темах. Окно Electron и e2e локально не запускались.

## Проверить себя

1. Почему кнопка не в заголовке раздела и не на вкладке?
   - Ответ: строка состояния общая для четырёх вкладок и остаётся, когда Assistant выключен.
   - Строки: `src/renderer/assistant/AssistantPanel.tsx:543-545`
