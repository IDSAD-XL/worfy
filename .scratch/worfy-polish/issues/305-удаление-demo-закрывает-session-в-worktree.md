# 305 — Удаление Demo project закрывает и Session в его worktree

Type: task
Status: claimed 2026-12-22T22:19Z
Branch: worfy-polish/305
Blocked by: 301
Source: review PR #3290 (worfy-polish/301), сосед вне diff-а, 2026-12-22

Кто: агент. Глубина review — `low`.

## Что происходит

`closeInside` в `src/main/getting-started/remove.ts` ищет Session-ы и Terminal-ы demo по пути. Session в git worktree
репозитория demo, который лежит вне его папки, после удаления остаётся открытой и пишет в репозиторий, которого нет.
«Remove project…» обычного Project-а с 301 такую Session закрывает.

## Готово, когда

- [ ] Contract test: Session и Terminal в worktree вне папки demo закрываются; те, что относятся к другому репозиторию, живы.
- [ ] Mutant (поиск по пути) — test красный.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/getting-started/remove.ts` — `closeInside`
- `src/main/projects/project-of-folder.ts`
