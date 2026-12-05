# 09 — Раздел «Harness без приложения» в описании Harness (en, ru)

Type: task
Status: open
Blocked by: 01, 07, 08
Source: [spec.md](../spec.md), «Ticket-ы», строка 09; «Решения по реализации» («Инструкция», «Обновление руками»);
решение владельца Q10 (объявлять незнакомым людям — после решения по лицензии); «Риски» (установка из клона); истории
1, 2, 3, 15, 21, 22; «Волны», Wave 3

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- `docs/features/harness.md` описывает установку из приложения (раздел «Installing from the app») и plugin; ручной
  установки нет. То же в переводе `docs/features/ru/harness.md`.
- Ticket-ы 01, 07 и 08 дают команды: установка через manifest в корне, проверка машины, qmd по согласию.

## Что строить

1. Раздел **«Harness without the app»** в `docs/features/harness.md` и его перевод в `docs/features/ru/harness.md`:
   установка, обновление (команда и как включить auto-update), удаление, `machine-check`, qmd по согласию, Git Bash
   обязателен на Windows, установка из клона — для разработки, что остаётся только в приложении (Autopilot,
   notifications, Mind map, Cards, Browser, Linked machines), конец Wave — команда следующей Wave.
2. Строку в `README.md`, которая зовёт незнакомых людей ставить Harness, **не добавлять**: она ждёт решения владельца
   по лицензии.

## Где в коде

- `docs/features/harness.md` — новый раздел
- `docs/features/ru/harness.md` — перевод

## Готово, когда

- [ ] Раздел «Harness without the app» есть в `docs/features/harness.md` и в переводе; каждая команда раздела
      совпадает с командой из Ticket-ов 01, 07 и 08.
- [ ] `README.md` не менялся.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
