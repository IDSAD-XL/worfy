# 546: Profile, подключение Project-а и личный список слов

Type: task
Status: done 2026-12-28T13:16Z
PR: #3610
Blocked by: None — can start immediately
Source: поиск ошибок 2026-12-28, чтение кода, head `17d054100`

Кто: агент. Глубина review — `high`. Номера строк — по этому head.

## Что получает человек

«Remove project…» отказывает до того, как закроет Session. «Move to Silent mode…» говорит о строках Claude в commit-ах. Личный список слов действует и тогда, когда файл сохранён с BOM.

## Что делаем

1. **[med]** Проверка на старую git-историю в папке Profile — до закрытия Session (`src/main/projects/remove.ts:137`, `:338-360`).
2. **[med]** Перенос в Silent mode при явном `attribution: "on"` говорит об этом и спрашивает; молча значение не меняется (ADR-0061).
3. **[med]** `privacy.json` с BOM читается, а битый файл называется, вместо молчаливого пустого списка (`harness/lib/privacy.cjs:235-245`).
4. **[med]** `bin/ticket` повторяет отказанный rename на Windows (`harness/bin/ticket:443-455`).
5. **[med]** Свой `HOME` на Windows: `.claude.json` ищется там же, где его берёт Claude Code (`src/main/vendors/claude/project-mcp.ts:121`); сначала найти в соседнем коде, что уже решено.
6. **[low]** «Profile saved.» называет поля, которые действуют после перезапуска; worktree не считается вторым репозиторием; линза с запятой не делится.
7. **[med]** Node, удалённый во время Resume, не оставляет живую Session (`src/main/agent/node-sessions.ts`, `resumeOn`): перед запуском Node берётся из Layout снова. Файл делит с 539.

## Готово, когда

- [x] Каждый взятый пункт: test, красный без исправления. Пункт, который test-ом не подтвердился, назван в «Итоге» с причиной.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <114 test files that name the changed modules>` exit 0 · mac - · 16d788f11a54c2c7160fc3214b2b9c557df3410a
  - evidence: test-run pass · `bash harness/bin/tests/<16 tests of the changed scripts>.test.sh` exit 0 · mac - · 16d788f11a54c2c7160fc3214b2b9c557df3410a
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <each of the 15 test files of the branch, alone> --repeats 9` exit 0 · mac - · e7e63d366513b8824231d8c067e2f7c239a740ab
  - evidence: test-run pass · `bash harness/bin/tests/<13 tests of the changed scripts>.test.sh` and `gate-failures.test.sh` exit 0 · mac - · e7e63d366513b8824231d8c067e2f7c239a740ab
  - evidence: review pass · PR #3588 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [x] Страницы docs/features говорят новое поведение.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 16d788f11a54c2c7160fc3214b2b9c557df3410a
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · e7e63d366513b8824231d8c067e2f7c239a740ab
  - evidence: review pass · PR #3588 · - - · 214914e8c7fbfedc6a7900a5d38de938c2ffbf01
- [ ] CI PR-а зелёный.

## Итог

Подтвердились все семь пунктов; от первой части пункта 6, строки о перезапуске, после review отказались (причина ниже).

1. **Remove project и прежняя Workflow folder.** «Move to Full mode…» оставляет git-историю Ticket-ов в `<Profile>/workflow`, а скрипт удаления из-за неё отказывает.
   Теперь preview видит эту папку при любом режиме: отказ виден в диалоге до закрытия Session, с кнопкой «Show in Finder». Тот же случай — Silent mode с папкой по
   выбору человека, если прежняя папка по умолчанию ещё что-то держит.
2. **Перенос в Silent mode при `attribution: "on"`.** Форма говорит, что строки Claude останутся, и предлагает checkbox «Turn the lines off», по умолчанию пустой.
   Значение пишется отдельной командой после переноса: отказанный перенос не меняет ничего. Ответ говорит, остались строки или выключены, и почему не вышло.
   Cancel снимает и эту отметку: она не ждёт следующего переноса.
3. **Личный список слов.** BOM пропускается. Файл, который есть, но не читается, теперь останавливает `evidence-check`, `story-check`, `review-draft-lint`, owner check и
   перенос gate failures: они называют файл и причину без самих слов и без пути с именем человека. Прежний test утверждал обратное («битый файл — пустой список»), он заменён.
   Битым считается и файл не в UTF-8 (cp1251, cp1252, UTF-16), и ссылка на файл, которого нет. То же правило кодировки у `scripts/check-personal.mjs --hash-from`.
4. **Занятый файл на Windows.** Повтор rename вынесен в `harness/lib/rename-busy.cjs`: до 50 попыток через 10 мс при EPERM, EACCES и EBUSY. Им пишут `ticket`, `land`,
   `wave-gate`, `profile-set` и `project-connect`; у каждого свой test с занятым файлом.
5. **Свой `HOME` на Windows.** Верное правило уже было в `src/main/harness/locate.ts`: домашняя папка процесса на Windows — `USERPROFILE`. Оно стало функцией `homedirIn`,
   и `.claude.json` ищется по ней же. Код Claude Code в этом месте прочитать не удалось (он собран в bytecode); опора — `os.homedir()` и замеры Epic-а worfy-windows.
6. **Форма Profile.** Worktree рядом со своим репозиторием не считается вторым ни в диалоге, ни в `project-connect --facts`. Когда рядом только worktree, отказ говорит об этом,
   а для bare репозитория в `.git` той же папки советует выбрать worktree, а не ту же папку. Запятая в скобках не делит линзу, а линзы, которые уже были в Profile,
   остаются как были, пока их не правят. Строки о перезапуске нет: с ticket 517 worfy замечает изменённый Profile сам, за две секунды, и строка говорила бы неправду.
7. **Resume удалённого Node.** Перед запуском Node берётся из Layout снова. Его нет — Session не начинается, и Resume из истории после этого работает. Заодно read-only Node,
   который передвинули во время чтения истории, оживает на новом месте.

Что стало другим: битый `privacy.json` раньше пропускал проверку молча, теперь она красная, пока файл не исправят.

Не проверено: настоящая Windows (пункты 3–5 проверены подменой платформы и отказом rename), e2e и живое приложение.

Осталось за рамками: повтора rename нет в `code-map`, `worktree-lock`, `review-history`, `pr-reply-draft` и в записи нескольких hook-ов. Перенос из Silent mode в Full
оставляет `attribution: "off"`, если его выключили здесь. Если в Profile одна линза — начало другой до её запятой и первую удалили, вторая разделится. По решению review
остались как есть и неактивная кнопка «Remove project», которая выглядит активной, и места без повтора rename.
