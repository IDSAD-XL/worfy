# 313 — «Remove project…» работает и тогда, когда папку перенесли или удалили

Type: task
Status: claimed 2026-12-23T04:40Z
Branch: worfy-polish/313
Blocked by: 312
Source: чтение жизни Project-а на main `8bd2248ac` агентом Orchestrator-а, 2026-12-23; test, который это показывает, красный

Кто: агент. Глубина review — `medium`.

## Что происходит

Подключить Project, перенести или удалить его папку в Finder, нажать «Remove project…». Отказ: «The Harness could not
tell which Profile … has: spawn …/node ENOENT». «Remove from list» убирает только строку. Profile и запись в gate registry
остаются, и из worfy их больше не удалить; подключить папку на новом месте под прежним именем нельзя: `project-connect`
отвечает «the name is taken».

## Что делаем

Папки нет — Profile ищется по пути Project-а в gate registry этого Mac или ПК, и удаление идёт обычным путём, с тем же
подтверждением. Диалог говорит, что папки нет. Не нашёлся один-единственный Profile — отказ прямо называет причину и
что делать. Папка на неподключённом диске выглядит так же: диалог предупреждает об этом, ничего не удаляется без «да».

## Готово, когда

- [ ] Contract test: папка перенесена, Profile и его запись в registry удалены, папку на новом месте можно подключить под прежним именем. Красный до правки.
- [ ] Два Profile-а, у которых есть этот путь, или ни одного — отказ с причиной, ничего не удалено.
- [ ] Silent mode: файлы Workflow folder остаются на диске или в Trash по тем же правилам, что сейчас; test.
- [ ] Mutant-ы красные, один из них — чужой Profile.
- [ ] `docs/features/projects.md` описывает случай.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/projects/remove.ts` — `removalPreview`, `registeredRepos`
- `harness/bin/project-connect` — «the name is taken»
