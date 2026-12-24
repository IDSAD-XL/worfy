# Code story — worfy-polish 362: Add integration: поиск всегда на виду

Kind: pr · Epic: worfy-polish · Ticket: 362 · PR: - · Language: ru

## 1. Что было не так

Поле поиска стояло внутри прокручиваемого окна и уезжало вверх, а у списка «From Claude plugins» была ещё и своя прокрутка.

- Требование: [Что происходит](../issues/362-add-integration-поиск-всегда-на-виду.md#что-происходит)

## 2. Одна прокручиваемая область

Code: `src/renderer/integrations/integrations.css:251-271` · key lines: 254, 255, 258, 259, 264

```css
.w-int-dialog--catalogue {
  display: flex;
  flex-direction: column;
  height: min(720px, calc(100vh - 32px));
  overflow-y: hidden;
}
.w-int-dialog--catalogue > .w-int-dialog__body {
  flex: 1;
  min-height: 0;
}
.w-int-catalogue__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  /* To the edges of the window: the scrollbar stands there, and the focus ring of a row is not cut. */
  margin: 0 calc(-1 * var(--space-4));
  padding: 2px var(--space-4);
}
```

- Что делает: делает каталог колонкой постоянной высоты, где прокручивается только область между поиском и Cancel.
- Почему здесь: `src/renderer/integrations/integrations.css` назван в «Где в коде». Высота постоянная, потому что окно стоит по центру: при каждой букве поиск сдвигался бы. Причина записана в комментарии.
- Без него: прокручивалось бы всё окно вместе с поиском.
- Требование: [Что делаем](../issues/362-add-integration-поиск-всегда-на-виду.md#что-делаем)
- Риски и пробелы test-ов: jsdom не считает размеры: test проверяет, какие элементы прокручиваются, а высоты 900 и 600 px проверены в headless Chromium на статической странице, не в приложении.

## 3. Поиск над списками

Code: `src/renderer/integrations/AddIntegrationDialog.tsx:154-167` · key lines: 155, 162, 163, 167

```tsx
          <input
            ref={search}
            type="search"
            className="w-int-field__input w-int-catalogue__search"
            aria-label="Search the catalogue"
            placeholder="Search by name or description"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              if (lists.current !== null) lists.current.scrollTop = 0
            }}
            data-testid="add-integration-search"
          />
          <div ref={lists} className="w-int-catalogue__scroll" data-testid="add-integration-scroll">
```

- Что делает: ставит поле первым под заголовком и при новом запросе возвращает прокрутку к началу.
- Почему здесь: `src/renderer/integrations/AddIntegrationDialog.tsx` назван в «Где в коде»; ticket требует начинать новый запрос с начала списка.
- Без него: после запроса человек видел бы середину или конец нового списка.
- Требование: [Что делаем](../issues/362-add-integration-поиск-всегда-на-виду.md#что-делаем)
- Риски и пробелы test-ов: после «← Catalogue» запрос тот же, но список начинается сверху.

## 4. Что находит запрос

Code: `src/renderer/integrations/AddIntegrationDialog.tsx:101-103` · key lines: 101, 103

```tsx
  const reuse = items.filter(({ integration, project: own }) => own?.enabled !== true && found(query, `${integration.label} ${serviceEntry(integration.service)?.name ?? integration.service}`))
  /** Whether worfy's list has more for the search than Custom server, which always stays. */
  const worfyFound = query.trim() === '' || view.worfy.some((entry) => entry.server.kind !== 'custom')
```

- Что делает: фильтрует и Integration-ы этой Machine (по label и имени сервиса) и решает, есть ли у списка worfy что-то, кроме Custom server.
- Почему здесь: ticket требует убрать заголовки разделов без совпадений; по каким словам искать Integration этой Machine, в ticket-е не записано.
- Без него: раздел «Already on this Machine» стоял бы над результатами любого запроса.
- Требование: [Что делаем](../issues/362-add-integration-поиск-всегда-на-виду.md#что-делаем)
- Риски и пробелы test-ов: строка об аккаунте claude.ai уходит вместе со своим разделом.

## 5. Как проверено

- `add-integration-dialog` — exit 0, с `--repeats 9` тоже exit 0. 11 mutant-ов, все красные. `pnpm lint`, `pnpm typecheck` — exit 0.
- gate fast, приложение и e2e не запускались: полный run — CI. Windows не проверялась.

## Проверить себя

### 1. Зачем каталогу постоянная высота?
Ответ: окно стоит по центру; если бы оно сжималось вместе со списком, поле поиска двигалось бы при наборе.
Строки: `src/renderer/integrations/integrations.css:251-256`

### 2. Запрос находит только плагин. Почему Custom server виден без заголовка «worfy»?
Ответ: Custom server остаётся при любом запросе, а заголовок показывается, только когда в списке worfy есть другое совпадение.
Строки: `src/renderer/integrations/AddIntegrationDialog.tsx:103-103`
