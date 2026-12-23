# 313 — «Remove project…» работает и тогда, когда папку перенесли или удалили

Type: task
Status: done 2026-12-23T05:39Z
PR: #3318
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects-remove.test.ts test/contract/projects.test.ts test/unit/remove-project.test.tsx --repeats 9` exit 0 · mac - · cc67ebf83ee9df2ab5cd18a10ba18c3e5916332f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects-remove.test.ts test/contract/projects.test.ts test/unit/remove-project.test.tsx --repeats 9` exit 0 · mac - · f0b6087a8ea333598f7307a234243a326b0cb3b6
- [ ] Два Profile-а, у которых есть этот путь, или ни одного — отказ с причиной, ничего не удалено.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects-remove.test.ts test/contract/projects.test.ts test/unit/remove-project.test.tsx --repeats 9` exit 0 · mac - · cc67ebf83ee9df2ab5cd18a10ba18c3e5916332f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects-remove.test.ts test/contract/projects.test.ts test/unit/remove-project.test.tsx --repeats 9` exit 0 · mac - · f0b6087a8ea333598f7307a234243a326b0cb3b6
- [ ] Silent mode: файлы Workflow folder остаются на диске или в Trash по тем же правилам, что сейчас; test.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects-remove.test.ts test/contract/projects.test.ts test/unit/remove-project.test.tsx --repeats 9` exit 0 · mac - · cc67ebf83ee9df2ab5cd18a10ba18c3e5916332f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/projects-remove.test.ts test/contract/projects.test.ts test/unit/remove-project.test.tsx --repeats 9` exit 0 · mac - · f0b6087a8ea333598f7307a234243a326b0cb3b6
- [ ] Mutant-ы красные, один из них — чужой Profile.
  - evidence: test-run pass · `node mutants.mjs` 17 mutants, each run of the tests exit 1 · mac - · cc67ebf83ee9df2ab5cd18a10ba18c3e5916332f
  - evidence: test-run pass · `node mutants.mjs` 19 mutants after the review, each run of the tests exit 1 · mac - · f0b6087a8ea333598f7307a234243a326b0cb3b6
- [ ] `docs/features/projects.md` описывает случай.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · cc67ebf83ee9df2ab5cd18a10ba18c3e5916332f
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · f0b6087a8ea333598f7307a234243a326b0cb3b6
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3313 · - - · 7d33bc17c8a06006a8f8edc7f2920287b2b67f70

## Где в коде

- `src/main/projects/remove.ts` — `removalPreview`, `registeredRepos`
- `harness/bin/project-connect` — «the name is taken»

## Итог

На прежнем `src/main/projects/remove.ts` 12 из 14 новых contract test-ов красные, с тем самым `spawn node ENOENT`.

- **Поиск Profile-а.** Папки нет — worfy берёт записи gate registry и ищет путь по правилам `bin/profile`: ближайшая запись
  самой папки или выше неё, иначе Profile над несколькими репозиториями, чья это общая папка. Это новый модуль
  `src/main/projects/missing-folder.ts`.
- **Сравнение путей.** Ссылки в уцелевшей части пути раскрываются. Регистр букв не важен, только если его не различает папка,
  где лежала пропавшая; на Windows он не важен никогда.
- **Отказы.** Ни одного Profile-а, несколько, registry не читается, папки Profile-а в Harness-е нет: причина и что делать, ничего
  не удалено. Одинокий репозиторий внутри пропавшей папки — чужой Project, его Profile не берётся.
- **Подтверждение.** Окно передаёт в main то, что показало: имя Profile-а, его пути в registry и была ли папка. Если с тех пор
  что-то изменилось, main отказывает и называет причину. Всё это сверяется ещё раз перед самым запуском `project-connect`,
  после закрытия Session-ов. Так теперь и для Project-а, чья папка на месте.
- **Диалог** говорит, что папки нет и что неподключённый диск выглядит так же.
- **Workflow folder.** Правила прежние: с Ticket-ами внутри — отказ, выбранная человеком папка остаётся.

`harness/bin/project-connect` не менялся: после удаления имя свободно само.

**После review (PR #3313, VERIFIED, четыре замечания уровня low).** Запись registry без Profile-а учитывается, как у
`bin/profile`: ближайшая такая запись — отказ, внутри пропавшей папки она не даёт считать папку общей. Перед скриптом
сверяются и пути из registry, раньше проверялась только папка. Добавлены test-ы: папка пропала, пока закрывались Session-ы;
папка, которую нельзя прочитать; файл на месте папки выше; NFC.

Не проверено: настоящий отключённый диск и собранное приложение; диск, который различает регистр букв, на этом Mac не
проверялся, эту ветку того же test-а проходит Linux в CI. gate fast не запускался: полный run делает CI.
