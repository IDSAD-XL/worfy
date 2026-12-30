# 07: Опрос в Session Codex

Type: task
Status: open
Blocked by: 06
Source: [spec.md](../spec.md), раздел 5

Кто: агент. Глубина review — `medium`. Номера строк — по main `26bbada51`.

## Что получает человек

`/grill-me`, `/grill-with-docs` и `/wayfinder` в Session Codex показывают раунд тем же опросом, и Session стоит в Needs you. Компонент, ответ, хранение и Needs you сделаны в Ticket-ах 02, 04 и 06.

## Что строить

### 1. Сначала проверка, до кода

- Модель Codex по умолчанию, skill `grilling`, три плана из `check/plans.mjs`, по три повтора: 9 раундов. Ещё 3 ответа с чужим раундом в файле. Читает та же функция, что у Claude.
- **Порог:** читаются 9 из 9, из чужих не нарисован ни один. Формат другой, но постоянный (например, без emoji) — он добавляется в чтение вместе с примерами, и 9 ответов собираются заново. Не вышло после двух правок — Ticket
  закрывается без кода, причина идёт в «Итог» и в `docs/features/sessions.md`: в Codex вопросы остаются текстом.

### 2. Включить

- Убрать условие «только Claude» в чате и в источниках Ask-ов.
- Вызов skill-а: набранный человеком виден (`command.kind === 'skill'`, `src/main/vendors/codex/session.ts:646`, `:305-307`). Имена: `grill-me`, `grill-with-docs`, `wayfinder`, `grilling`. Skill, который модель взяла сама, эта часть кода не
  видит: тогда ответ «неизвестно», и решают остальные условия.
- **Проверь первым,** показывает ли app-server событие о таком skill-е. Показывает — правило то же, что у Claude.
- Что Session прочитала: у Codex файлы часто читает shell. Его вывод тоже участвует в сверке.

## Проверка на настоящем Codex (30 декабря 2026, Orchestrator)

Как шла: `check/run-codex.mjs`, Codex 0.166.0 из `node_modules`, `codex app-server` с временными `HOME` и `CODEX_HOME`, Harness поставлен туда теми же двумя командами, что даёт worfy (`plugin marketplace add`, `plugin add`), модель и effort по умолчанию (`gpt-6.3-astra`, `low`), `approvalPolicy: never`, `sandbox: read-only`. Hook-и plugin-а не работали: Codex не выполняет их, пока человек их не одобрил.

| Что | Число |
|---|---|
| Раунды, которые читает `src/shared/polls/round.ts` | 9 из 9 |
| Вопросов в раунде | от 7 до 11, у каждого есть совет |
| Вопросов с вариантами | 0: модель ставит вопрос так, что ответ «да» принимает совет |
| Чужие раунды, нарисованные опросом | 0 из 3 (без сверки с прочитанным был бы 1) |

Порог выполнен, чтение менять не нужно.

**Видно ли, что модель взяла skill сама.** Отдельного события у app-server нет: ни один из 12 ответов не дал уведомления или item-а о skill-е. Но в 9 из 9 раундов после `$worfy:grill-me` модель прочитала `…/skills/grilling/SKILL.md` командой shell-а, и item `commandExecution` несёт `commandActions` с `type: "read"` и путём этого файла. Это и есть признак вызова: прочитан файл `SKILL.md` из папки `skills/grilling`. Skill, который набрал человек, виден по item-у `skill` во входе хода.

## Чего здесь нет

Нового компонента и других различий на экране. При форме A — ни одного нового знака в том, что получает Codex.

## Где в коде

- `src/shared/polls/round.ts`, `src/renderer/session/Transcript.tsx`, `src/main/asks/sources.ts`, `src/main/vendors/codex/session.ts`
- `docs/features/sessions.md` и русская страница

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Числа проверки из пункта 1 — в «Итог».
- [ ] Contract test `test/contract/polls-codex.test.ts` на fake app-server, образец — `habits-codex.test.ts`: после `/grill-me` раунд прочитан; раунд из файла, который показал shell, — текст; сообщения к Codex не изменились ни на знак.
- [ ] Contract test источников: Session Codex с раундом даёт Ask, после ответа он ушёл.
- [ ] E2E `test/e2e/codex-session.spec.ts`: раунд Codex нарисован опросом, ответ ушёл одним сообщением.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
