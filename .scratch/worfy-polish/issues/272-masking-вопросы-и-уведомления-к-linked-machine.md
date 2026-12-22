# 272 — Masking: вопросы агента и уведомления уходят на Linked machine без имён вместо значений

Type: task
Status: claimed 2026-12-22T05:06Z
Branch: worfy-polish/272
Blocked by: —
Source: review PR #3230 (audit-2026-12-21/11), 2026-12-22. Начинать после merge этого PR-а: он вводит общее место,
где событие клиента маскируется.

Кто: агент. Глубина review — `high`: это выход данных с машины.

## Что происходит

Audit 11 закрывает живые события Session-а: Linked machine получает имена `‹TYPE_N›` вместо значений. Остались три пути:

- **`asks.get` и `asks.changed`** (`src/main/ipc/asks.ts`, `asksHandlers`): список вопросов уходит удалённому клиенту
  как есть. В нём команда из запроса разрешения и текст вопросов агента.
- **Уведомления** (`src/main/notify.ts`, `notify` → `this.link?.send(note)`): одна и та же запись показывается здесь и
  отправляется на Linked machines. В её тексте команда, вопрос или начало ответа агента.
- **Ошибка, на которой остановилась Session,** в `sessions.changed` и `orchestrator.changed`: её текст уходит как есть.

`docs/features/masking.md` перечисляет эти тексты в разделе «What Masking does not cover»; после тикета строка уходит.

## Что делаем

Все три пути маскируют текст для удалённого клиента тем же способом, что и живые события после audit 11. На своей машине
вопрос и уведомление показывают настоящие значения, как сейчас. Ответ, пришедший с Linked machine, переводится обратно
в значения до того, как попадёт агенту. Masking не сработал (нет словаря, ошибка) — текст на Linked machine не уходит,
вместо него короткая строка без содержания.

## Готово, когда

- [ ] Test: удалённый клиент получает от `asks.get` и в `asks.changed` имена вместо значений — команда запроса
      разрешения, вопрос, варианты ответа; местный клиент получает значения.
- [ ] Test: уведомление на Linked machine — с именами, показанное здесь — со значениями; виды `result`,
      `permission_request` и вопрос.
- [ ] Test: ответ с Linked machine, в котором стоит имя, доходит до агента со значением.
- [ ] Test: текст ошибки Session в `sessions.changed` и `orchestrator.changed` — с именами на Linked machine, со
      значениями здесь.
- [ ] Test: ошибка masking — текста на Linked machine нет.
- [ ] `docs/features/masking.md` больше не называет эти тексты непокрытыми.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/ipc/asks.ts` — `asksGet`, `asksChanged`
- `src/main/notify.ts` — `notify`, `SharedNote`
- `docs/features/masking.md`
