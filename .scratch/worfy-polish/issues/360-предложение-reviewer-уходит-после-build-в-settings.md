# 360 — Предложение собрать reviewer уходит, когда reviewer уже собирают из Project settings

Type: task
Status: claimed 2026-12-23T23:56Z
Branch: worfy-polish/359
Blocked by: None — can start immediately
Source: чтение `src/renderer/projects/review-offer.ts` на main `1c6ffd717`, 2026-12-24; красный test

Кто: агент. Глубина review — `low`.

## Что происходит

На экране toast «Build a reviewer in your team's style?». Человек нажимает «Build» в Project settings. Toast остаётся, и его «Build»
запускает вторую Session генератора. `review-offer.ts` закрывает toast только по ответу `later`, `ProjectSettings.tsx` о нём не знает.

## Что делаем

- Удачный `projects.reviewer.build` закрывает предложение этого Project-а в каждом окне, где оно открыто. Ответ «Later» при этом не записывается.
- Отказ сборки оставляет toast.

## Готово, когда

- [ ] Test: «Build» в Project settings при открытом предложении: toast ушёл, Session генератора одна, «Later» не записан; второе окно тоже закрывает.
- [ ] Test: сборка отклонена: toast на месте.
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/projects/review-offer.ts`, `src/renderer/shell/ProjectSettings.tsx`
