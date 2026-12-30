# 07: Assistant открыт телефону как экрану

Type: task
Status: open
Blocked by: 02
Source: [spec.md](../spec.md), «Что добавить в worfy», пункт 5; вопрос 3 («да», владелец 2026-12-30)

Кто: агент. Глубина review — `high` (права на Assistant-а).

## Что получает человек

С телефона виден тот же список «ждёт тебя» и тот же чат Assistant-а, что на компьютере. На вопрос чата «можно ли выполнить команду» можно ответить с телефона.

## Что строить

1. Вторая роль рядом с парой — **экран**: телефон с Full access. Ему открыты `assistantHome.open`, `.changed`, `.steps` и `.do`. Каналы пары (`items`, `mark`, `act`, `join`, `yield`, `separate`, `set`, `settings`) закрыты. Домом Assistant-а телефон не бывает. Работает и без пары, и с парой.
2. Компьютер, где Assistant не работает, отвечает словами и именем того, где он работает.
3. Вопросы чата о командах уходят телефону с Full access целиком: команда, причина, варианты. Ответ принимается один раз, второй получает «Already answered». Второй компьютер пары — как раньше, только число.
4. Доступ забрали или телефон убрали — подписки кончаются сразу.
5. Amendment-ы ADR-0066 (доступ Linked machine) и ADR-0129 (один Assistant на две Machine): третий участник — экран.

## Где в коде

- `src/main/assistant/home/caller.ts`, `src/main/ipc/assistant-home-view.ts`, `src/shared/ipc/assistant-home-view.ts`
- `docs/features/assistant.md`, `link.md` и русские страницы

## Готово, когда

- [ ] Contract test: телефон с Full access читает, пишет и отвечает; без Full access, компьютер вне пары и телефон к закрытым каналам получают отказ.
- [ ] Contract test: два ответа на один вопрос — принят один; Remove посреди подписки её кончает.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
