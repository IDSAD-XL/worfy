# 572: Acceptance говорит, что последнее чтение не удалось, и мелочи 543

Type: task
Status: done 2026-12-28T19:36Z
PR: #3632
Blocked by: 543
Source: review worfy-polish/543 (PR #3585), находки уровня low, 2026-12-28

Кто: агент. Глубина review — `low`.

## Что делаем

1. Папку Project-а перенесли или отключили диск: сохранённые проверки остаются, и рядом стоит строка, что последнее чтение не удалось, с причиной (`src/main/acceptance/service.ts:279-285`).
2. Причина неудачного чтения стирается для каждого Project-а не из списка (`service.ts:266`), и это держит test.
3. Обводка карточки Schedule уходит вместе с фокусом и не возвращается от щелчка (`src/renderer/schedules/open.ts:18`).

## Готово, когда

- [ ] Пункты 1–3: test на каждый, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 -t "ticket 572" test/contract/acceptance-service.test.ts test/unit/acceptance-view.test.tsx test/unit/acceptance-section.test.tsx test/unit/schedules-view.test.tsx` exit 0 · mac - · a7566c6f7fe751ce97e38820f66facf608cc868f
  - evidence: review pass · PR #3618 · - - · 17fe27175022e9c0c11cd510a2e6c19deb587e81
- [ ] `docs/features/acceptance.md` и русская страница говорят про строку. CI PR-а зелёный.

## Где в коде

- `src/main/acceptance/service.ts`, `src/renderer/acceptance/AcceptanceView.tsx`, `src/renderer/schedules/open.ts`

## Итог

Acceptance говорит, что проверки могли устареть, и почему.

1. **Строка о неудачном чтении.** Проверки последнего удачного чтения остаются, над группами стоит «The last read of the Tickets of <Project> failed, so its checks may be out of date: <причина>». В разделе Acceptance в sidebar — короткая строка с причиной в tooltip.
2. **Папку перенесли или отключили диск.** Одной правки на месте из ticket-а не хватило: проба с настоящей папкой показала, что перенос папки целиком не даёт hub-у ни одного события, и чтения, которое не удалось бы, нет. Поэтому служба Acceptance раз в минуту сама смотрит, на месте ли папка: «… Project folder not found: <путь>». Папка вернулась — строка уходит.
3. **Причина ушедшего Project-а стирается**, и для того, чью модель открыть не удалось. Раньше он оставался назван после ухода из списка, а вернувшись, показывал старую причину.
4. **Обводка Schedule** уходит вместе с фокусом и от щелчка не возвращается. Уход с вида Schedules её тоже снимает. Переключение в другую программу и обратно не снимает: карточка остаётся в фокусе.

В qmd нашлись worfy-polish 543 и `docs/features/acceptance.md`; решений против строки нет.

### Не изменилось

- Canvas и Needs you о перенесённой папке по-прежнему не узнают до следующего чтения: причина в `src/main/workflow/watch.ts`, вне этого ticket-а. По той же причине строка уходит с возвращением папки, хотя слежение за файлами после отключения диска само может не ожить.
- Повторно Ticket-ы читаются, как раньше: с изменением файлов или с «Check again».

Снимки в обеих темах: Acceptance 1100 и 560 px, раздел sidebar 300 px. Не запускались gate fast, e2e, окно приложения и Windows.
