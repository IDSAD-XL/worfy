# 367 — Assistant: поле ввода растёт вместе с текстом, как в Session

Type: task
Status: claimed 2026-12-24T01:07Z
Branch: worfy-polish/367
Blocked by: None — can start immediately
Source: сообщение владельца со снимком экрана, 2026-12-24

Кто: агент. Глубина review — `low`.

## Что происходит

Поле «Ask Assistant…» всегда одной высоты: две строки текста уже обрезаны и прокручиваются. Поле Session растёт до предела.

## Что делаем

- Поле растёт со строками до того же предела, что поле Session, дальше прокручивается; после отправки возвращается к одной строке.
- Берётся тот же приём, что у поля Session, а не второй такой же. Кнопка Send стоит так же, как у поля Session.
- Черновик остаётся при смене вкладки, закрытии панели и перезапуске, как у поля Session: через тот же `drafts.ts`.

## Готово, когда

- [ ] Test: черновик переживает закрытие панели и перезапуск, уходит с отправкой.
- [ ] Снимки на тёмной и светлой теме: одна строка, четыре строки, больше предела; рядом поле Session для сравнения отступов.
- [ ] `docs/features/assistant.md` говорит то же. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/assistant/AssistantPanel.tsx`, `src/renderer/assistant/assistant.css`, `src/renderer/session/drafts.ts`, `src/renderer/session/MessageInput.tsx`
