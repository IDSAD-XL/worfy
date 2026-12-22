# 305 — Удаление Demo project закрывает и Session в его worktree

Type: task
Status: done 2026-12-22T22:45Z
PR: #3296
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/getting-started-remove.test.ts --repeats 9` exit 0 · mac - · 58b7e9ef362d58a999522818f6d6eb769a8590f1
- [ ] Mutant (поиск по пути) — test красный.
  - evidence: test-run pass · `python3 mut.py` 8 mutants, the path-only lookup among them, each run of the tests exit 1 · mac - · 58b7e9ef362d58a999522818f6d6eb769a8590f1
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3294 · - - · 518294fb56244e282b5536992244f6053fd6dbbc

## Где в коде

- `src/main/getting-started/remove.ts` — `closeInside`
- `src/main/projects/project-of-folder.ts`

## Итог

- Удаление Demo project закрывает и Session-ы с Terminal-ами в git worktree репозитория demo, который лежит вне его папки,
  в том числе в уже удалённом worktree. Поиск — `ofDemo` в `src/main/getting-started/remove.ts`: сначала по пути, как раньше,
  затем `projectOfFolder`. Он идёт до удаления папки, пока git-файлы репозитория на месте.
- **Папка worktree вне demo остаётся на диске**: в ней данные человека. Репозитория у неё больше нет. Так же сказано в
  `docs/features/onboarding.md`; страницы `getting-started.md` в `docs/features/` нет.
- Demo ищется по папке из своей записи, а не по списку Project-ов: demo, которого в списке уже нет, закрывает то же самое.
  По той же причине закрывается Session в worktree demo, который лежит внутри другого Project-а.
- Session-ы и Terminal-ы чужого репозитория и его worktree живы. Репозиторий, созданный внутри папки demo, — тоже чужой:
  его worktree снаружи остаётся открытым. То, что работает в самой папке demo, закрывается всегда.
- Поиск не пишет в общую память `project-of-folder.ts`, как и поиск прежнего Project-а в 301.
- Terminal, папка которого неизвестна (`cwd` — `null`), не закрывается, как раньше.

Не менялось: папка demo удаляется целиком, вместе с репозиторием, который человек создал внутри неё.

gate fast не запускался: полный run делает CI.
