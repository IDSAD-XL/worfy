# 05 — worktree-lock предупреждает о второй Session и забывает упавшую

Type: task
Status: claimed 2026-12-13T07:29Z
PR: #3009
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — HIGH», находка H6; раздел «Выжившие — MED», находки M2 и M7

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `a0102fac3` `harness/bin/worktree-lock` ведёт registry Session-ов каждого рабочего дерева
(`$HARNESS_HOME/worktree-sessions/<дерево>.json`) и предупреждает, когда в одном дереве работают две Session.
Hook SessionStart вызывает `claim` (`:389`), hook Stop — `beat` (`:417`). Текст предупреждения строит `describe`
(`:339`): без других Session он `null` (`:341`), иначе «The working tree … is held by session …» (`:357`) или
«… is held by this session, but … are here too». `beat` молчит, пока набор других Session не изменился: в записи
хранится `told`, отпечаток уже объявленного набора, и `beat` говорит при `prev === undefined || prev !== ids`
(`:431`). Запись живая, пока `sane` (`:238`) её принимает: среди условий — TTL, `now - e.seen <= TTL_MS` (`:245`;
`TTL_MS` 60 минут по умолчанию, `:177`). Записи, которые `sane` не принимает, удаляются при чтении (`:309`).

Выжившие mutant-ы:

1. H6: `!others.length` → `others.length < 2` на `:341`. С одной другой Session `describe` отвечает `null`: вторая
   Session в том же дереве не получает предупреждения о первой, и обе правят одни файлы.
2. M2: убрано `|| prev !== ids` на `:431`. Session, у которой `told` уже записан, на Stop не сообщает о новой
   Session, пришедшей после неё.
3. M7: убрано условие TTL на `:245`. Запись упавшей Session (Stop и SessionEnd не пришли) остаётся живой навсегда, и
   каждая новая Session видит «held by session» об уже несуществующей.

Test-ы остаются зелёными: единственный test-файл скрипта, `harness/bin/tests/worktree-lock-prune.test.sh`, проверяет
prune и поле `root` записи, но не текст, который `claim` и `beat` пишут в stdout. Старые записи (`started` и `seen`
1000) там есть только в случаях prune (`:85`).

## Что делаем

Добавить test-ы в `harness/bin/tests/worktree-lock-prune.test.sh`, новым разделом перед разделом 7 (`:224`), со своим
`HARNESS_HOME` и деревом (`tree`, `:45`). Helper-ы: `wl` (`:36`; он снимает `WORKTREE_LOCK_TTL_MIN`, так что TTL — 60
минут), `claim` (`:41`), `entry` (`:46`), `slug` (`:50`). `beat` вызывается так же, как в `:76`.

1. H6: `claim` Session A, потом `claim` Session B в том же дереве → stdout B содержит «held by session»; stdout A
   пустой.
2. M2: `beat` Session A (её запись создаётся с `told` `""`), `claim` Session B, снова `beat` A → stdout второго `beat`
   A называет Session B (её короткий id) и содержит «are here too».
3. M7: в файл registry дерева (`<HARNESS_HOME>/worktree-sessions/<slug дерева>.json`) записать запись Session A с
   `started` и `seen` два часа назад (`Date.now() - 7200000`, вычисленные в test-е, не 1000), потом `claim`
   Session B → stdout B пустой.

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

Это изменение скриптов Harness: кроме `ci-ok`, должен быть зелёным CI job Windows harness-scripts. Если новому test-у
нужна ветка по платформе (darwin, win32), он подставляет платформу сам, а не зависит от runner-а.

## Готово, когда

- [ ] Test 1 в `harness/bin/tests/worktree-lock-prune.test.sh`: с mutant-ом H6 «`!others.length` →
      `others.length < 2`» (`harness/bin/worktree-lock:341`) он красный, без mutant-а — зелёный. Исполнитель ставит
      mutant в своём worktree, запускает файл (`bash harness/bin/tests/worktree-lock-prune.test.sh`), снимает mutant
      (`git checkout -- harness/bin/worktree-lock`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `bash harness/bin/tests/worktree-lock-prune.test.sh` exit 1 with mutant H6 (others.length < 2 at harness/bin/worktree-lock:341), exit 0 without it · mac - · ab4dd37e0
- [ ] Test 2 там же: с mutant-ом M2 «убрать `|| prev !== ids`» (`:431`) он красный, без mutant-а — зелёный; оба exit
      code записаны как evidence тем же порядком.
  - evidence: test-run pass · `bash harness/bin/tests/worktree-lock-prune.test.sh` exit 1 with mutant M2 (no || prev !== ids at harness/bin/worktree-lock:431), exit 0 without it · mac - · ab4dd37e0
- [ ] Test 3 там же: с mutant-ом M7 «убрать `now - e.seen <= TTL_MS`» (`:245`) он красный, без mutant-а — зелёный;
      оба exit code записаны как evidence тем же порядком.
  - evidence: test-run pass · `bash harness/bin/tests/worktree-lock-prune.test.sh` exit 1 with mutant M7 (no now - e.seen <= TTL_MS at harness/bin/worktree-lock:245), exit 0 without it · mac - · ab4dd37e0
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `bash harness/bin/tests/worktree-lock-prune.test.sh` exit 0 (passed 42, failed 0; only a new section 6b added) · mac - · ab4dd37e0
- [ ] CI job Windows harness-scripts зелёный на head PR.
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/bin/tests/worktree-lock-prune.test.sh` — критерии 1–4 (extend: новый раздел перед разделом 7, `:224`; helper-ы `:36`, `:41`, `:45`, `:46`, `:50`)

## Где в коде

- `harness/bin/worktree-lock` — `TTL_MS` (`:177`), `sane` (`:238`, TTL `:245`), удаление неживых записей (`:309`), `describe` (`:339`, `:341`, текст `:357`), `claim` (`:389`), `beat` (`:417`, `:431`).
- `harness/bin/tests/worktree-lock-prune.test.sh` — helper-ы (`:36`–`:50`), `beat` из папки дерева (`:76`), старые записи prune (`:85`), раздел 7 (`:224`).

## Итог

- Новый раздел 6b в `harness/bin/tests/worktree-lock-prune.test.sh:226-255`, перед разделом 7, со своими
  `HARNESS_HOME` и деревьями: `claim` второй Session выводит «held by session aaaa1111» о первой, а `claim` первой
  молчит; второй `beat` Session A называет пришедшую после неё Session B (`bbbb2222`) и содержит «are here too»;
  запись с `started` и `seen` два часа назад не даёт `claim` новой Session ничего вывести, и `claim` читает тот же
  файл registry (второго файла нет — test не проходит впустую при другом имени файла).
- Код верен и сейчас: правки в `harness/bin/worktree-lock` нет. Существующие test-ы не тронуты, к заголовку файла
  добавлен пункт 6; файл — 42 passed, 0 failed.
- Mutant H6 (`others.length < 2`, `worktree-lock:341`) — exit 1, красные test-ы `claim` и `beat`; mutant M2 (убрано
  `|| prev !== ids`, `:431`) — exit 1, красный test `beat`; mutant M7 (убрано `now - e.seen <= TTL_MS`, `:245`) —
  exit 1, красный test записи упавшей Session. Без mutant-а — exit 0.
