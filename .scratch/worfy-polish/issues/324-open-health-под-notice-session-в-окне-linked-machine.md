# 324 — Окно на Linked machine: «Open Health» под notice-ом Session ведёт на эту Machine

Type: task
Status: claimed 2026-12-23T05:40Z
Branch: worfy-polish/324
Blocked by: 310, 321
Source: замечание implementer-а тикета 321, 2026-12-23; найдено чтением кода, не воспроизведено

Кто: агент. Глубина review — `low`.

## Что происходит

В окне на Linked machine Session идёт на той Machine. Её notice говорит о той Machine: у Codex нет токена gh
(`src/main/vendors/codex/session.ts`), hook-и Harness не работают (`src/main/vendors/claude/harness-hooks.ts`). Ссылки «Open Health» и
«Open Health check» под ним (`src/renderer/session/Transcript.tsx`) открывают Health этой Machine, где всё может быть исправно.
Тикет 321 исправил это же для трёх мест с отказом GitHub (`src/renderer/settings/OpenHealthCheck.tsx`).

## Что делаем

- В таком окне вместо обеих ссылок — строка с именем Machine. Правило берём из `OpenHealthCheck.tsx`, а не пишем второе.
- Слова строки не говорят о входе `gh` там, где notice о другом: «Open Health check on <имя>» или близко к этому.

## Готово, когда

- [ ] Test на обе ссылки: окно на этой Machine и окно на Linked machine; слова подходят к notice-у о hook-ах.
- [ ] Страницы в `docs/features/` обновлены. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/session/Transcript.tsx` — `NoticeBlock` и строка notice-а
- `src/renderer/settings/OpenHealthCheck.tsx`
