# Code story — worfy-polish 627: test сохранения в редакторе Pipeline не обгоняет сброс несохранённых правок

Kind: pr · Epic: worfy-polish · Ticket: 627 · PR: - · Language: ru

## 1. Что было не так

Test ждал предупреждение после Save и сразу читал признак несохранённых правок. Редактор сбрасывает его в `useEffect`, после render-а с предупреждением. На Windows runner-е test прочитал старое значение дважды подряд, и `main` стал красным.

- Требование: [Что сейчас](../issues/627-гонка-в-settings-search-test.md#что-сейчас)

## 2. Test ждёт и сброс правок

Code: `test/unit/settings-search.test.tsx:566-568` · key lines: 568

```tsx
      expect((await screen.findByTestId('pipeline-commit-warning')).textContent).toContain('no commit here')
      // The editor lets go of its edits in an effect after the render that shows the warning.
      await waitFor(() => expect([shownTitle(), useSettingsUnsaved.getState().edits, left()]).toEqual(['Pipeline', null, [['Workflow', 'Pipeline -', 'Pull requests 1']]]))
```

- Что делает: повторяет ту же проверку, пока признак правок не сброшен или не истёк общий предел ожидания.
- Почему здесь: это упавшая строка из CI; ticket называет этот файл.
- Без него: test зависит от того, успел ли `useEffect` выполниться до чтения.
- Требование: [Что делаем](../issues/627-гонка-в-settings-search-test.md#что-делаем)
- Риски и пробелы test-ов: задержка до предела ожидания больше не делает test красным. Если сброса нет совсем, он красный.

## 3. Как проверено

- Сброс задержан на 100 и 400 ms: прежний test красный с той же ошибкой, что в CI, новый зелёный. При 20 ms зелёные оба.
- Сброс убран: новый test красный.

- Требование: [Готово, когда](../issues/627-гонка-в-settings-search-test.md#готово-когда)

## Проверить себя

1. Почему недостаточно дождаться предупреждения на экране?
   - Ответ: предупреждение появляется при render-е, а правки сбрасывает эффект, который React выполняет позже.
   - Строки: `test/unit/settings-search.test.tsx:567`
2. Скроет ли `waitFor` поломку, при которой правки не сбрасываются?
   - Ответ: нет, условие не выполнится до конца ожидания, и test упадёт.
   - Строки: `test/unit/settings-search.test.tsx:568`
