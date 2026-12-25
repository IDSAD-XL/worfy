# 416 — Перенос Full ↔ Silent: отставший checkout, commit вне main и несохранённые правки не прячут Tickets

Type: task
Status: done 2026-12-25T06:19Z
PR: #3458
Branch: worfy-polish/416
Blocked by: 380
Source: scan 2026-12-25 (архив, Bindings, правки Epic, перенос workflow files), дефекты 1–3; review 408 и 380; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

1. «Move to Silent mode…» берёт файлы из checkout-а, а окно в Full mode читает `origin/main`. Папка Project-а отстала от main (для worfy это обычно, ADR-0107): Tickets возвращаются в старое состояние, а новые пропадают из списка. Форма отвечает «Moved to Silent mode». Файлы остались только в истории `origin/main`, человеку об этом не сказано (`harness/lib/workflow-move.cjs`, `planMove`).
2. «Move to Full mode…» делает commit в локальной ветке. Окно читает `origin/main`, поэтому список Tickets пуст или показывает старые версии, пока commit туда не попадёт. Форма говорит об успехе без слова об этом (`src/main/ipc/profile-edit.ts`, `EditProfile.tsx`).
3. Правка обзора Epic-а после Done, но без Save (хранится в `epic-edits.json`), после переноса в Silent mode не видна: `unsavedEdits` в `src/main/ipc/epic.ts` без ref отдаёт пустой список. Перенос о ней не предупреждает.
4. Перенос ждёт только работающие Session (`AT_WORK`). Session, чей ход кончился, а фоновая задача или фоновый Subagent ещё пишет файлы, его не держит.
5. Git держит часть файлов под `docs/adr`, а часть под `docs/ADR`: перенос молчит о второй части.

Red test-ы пунктов 1–3: `worfy-orch/scans/archive/move-main.test.ts.txt` (положить в `test/contract/`).

## Что делаем

- Пункт 1: отказ до любой записи. Правило: для каждого файла под переносимыми путями сравнить blob в main, в HEAD и в их merge-base. Если main отличается и от HEAD, и от merge-base, checkout отстал. Так ветка, чьи файлы уже влиты squash-ем, не получает ложного отказа, а свои ещё не влитые commit-ы не мешают. Файл, удалённый в main, но живой в HEAD, — тоже отставание. Main — та же ветка, что читает окно (`main-ref.ts`: `origin/HEAD`, иначе `origin/<main>`; для `local-green` локальная main). Ветки нет — проверка не мешает. Нет общего merge-base — отказ при любом отличии. Fetch перенос не делает.
- Текст отказа простыми словами: папка отстала от main, сколько файлов, что сделать (pull, потом перенести снова).
- Пункт 2: перенос не отменяем и ничего не push-им. Если main, которую читает окно, не содержит commit-а переноса, форма называет ветку и говорит, что Tickets появятся, когда commit попадёт в main. То же коротко сказано в подтверждении до переноса.
- Пункт 3: отказ, если в `epic-edits.json` есть правки, которых нет в main: сколько их и что сначала нужен Save или Discard. Правки не удаляем.
- Пункт 4: Session с живой фоновой задачей держит перенос так же, как работающая. Возьми признак, который worfy уже ведёт; если его нет в main process, остановись и напиши, чего не хватает.
- Пункт 5: отказ с именами обоих путей, как уже делает отказ про другое имя в git.
- Перенос из командной строки (`profile-set --move`) получает пункты 1 и 5; пункты 3 и 4 знает только приложение.
- Прежняя версия Harness у окна и новый ответ: поле, которого нет, не ломает форму.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; для пункта 1 также squash-merge, свои commit-ы поверх main, чужая ветка, нет `origin`, `local-green`, файл удалён в main. Отказ ничего не пишет на диск и не делает commit-ов.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts test/contract/profile-move-main.test.ts test/unit/edit-profile.test.tsx` exit 0, the new tests with `--repeats 9` exit 0; the three tests of the scan on the base exit 1 · mac - · acc0bced1540871b9c493ac9ae959d9f0f673bae
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts test/contract/profile-move-main.test.ts` exit 0, the new tests of review round 1 with `--repeats 9` exit 0 · mac - · 2a8d7cc732e1c13f0623f25567890f1d6fa1f83f
- [x] Прежние test-ы переноса, Profile и правок Epic зелёные, mutant-ы красные. `docs/features` о режимах говорит то же, что код.
  - evidence: test-run pass · `bash harness/bin/tests/profile-set-move.test.sh` exit 0, `bash harness/bin/tests/profile-set-move-recover.test.sh` exit 0; mutants of the new conditions red · mac - · acc0bced1540871b9c493ac9ae959d9f0f673bae
  - evidence: gate pass · `gate fast` exit 0 · mac - · acc0bced1540871b9c493ac9ae959d9f0f673bae
  - evidence: gate pass · `gate fast` exit 0; `profile-set-move.test.sh`, `profile-set-move-recover.test.sh`, `plugin-neutral.test.sh` exit 0; mutants of review round 1 red · mac - · 2a8d7cc732e1c13f0623f25567890f1d6fa1f83f
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3430 · - - · 186ab59eb4d59faee39fc112d55330658c4d4e1f

## Где в коде

- `harness/lib/workflow-move.cjs` — `planMove`
- `src/main/ipc/profile-edit.ts` — `profileEdit.move`
- `src/main/ipc/epic.ts` — `unsavedEdits`
- `src/main/workflow/main-ref.ts` — какую main читает окно
- `src/renderer/projects/EditProfile.tsx` — `move`

## Итог

Дефекты 1–3 подтвердились: три test-а scan-а на базе красные. Пункты 4 и 5 подтверждены своими test-ами.

1. **Папка отстала от main.** Перенос в Silent mode отказывает до первой записи: сколько файлов, первые пять имён, команда (`git pull --no-rebase origin main` или
   `git merge main`). Правило из «Что делаем» уточнено в двух местах:
   - оно отказывало бы ветке, которую влили squash-ем, а потом продолжили. Теперь такая ветка не отстаёт, если версия main есть в её прошлом;
   - оно пропускало бы ветку с влитым Ticket-ом, который main потом откатил: main снова как в merge-base, а в папке осталась снятая версия. Теперь это отказ.
2. **Возврат в Full mode.** Форма называет ветку, где лежит commit, и main, где его ещё нет; то же коротко сказано в подтверждении. Это считает приложение
   той же функцией, которой окно выбирает main, поэтому работает и с прежней версией Harness. С `local-green` на main окно читает папку, и строки нет.
3. **Правки обзора без Save.** Отказ с их числом и файлами; сами правки остаются. Отправленная через Save, но ещё не влитая правка тоже считается.
4. **Фоновая задача.** Признак есть в main process: `Session.backgroundTasks()`, его же ждёт «Restart when idle». Держит перенос в обе стороны.
5. **`docs/adr` и `docs/ADR`.** Отказ с обоими именами, в обе стороны.

Что стоит знать:

- Своё удаление файла в ветке, ещё не влитое в main, перенос не останавливает: Ticket, который окно показывало из main, после переноса не виден.
- Если ветка сама вернулась к версии, которую main уже сменил, будет отказ. После `git pull` он снимается.
- Main берётся такой, какой её оставил последний fetch.
- Если main не находится или с `local-green` папка стоит на main, обзор правок не показывает. Отказ называет команду, после которой он их покажет.
- `git pull --no-rebase` всё равно откажет, если у человека в настройках git стоит `pull.ff=only`, а в папке есть свои commit-ы.
- Project, записанный в списке путём через ссылку, раньше не находил на время переноса своих наблюдений за документами (по коду). Теперь находит, и правки тоже.
- Подтверждение переноса живёт в `src/renderer/projects/MoveWorkflow.tsx`, поэтому правка и там.

### Review

Round 1 (medium, один reviewer, head `89e60b974`): REJECTED, пять замечаний, все подтвердились.

1. **Правка, которую main уже имел и сменил, держала перенос.** Теперь её узнаёт то же правило, что у Save (`againstMain` в `src/main/ipc/epic-edit.ts`).
   Если окно читает папку, правки сверяются с commit-ом папки и с локальной main, а отказ называет файлы и команду, после которой обзор их покажет:
   `git checkout --detach`, `git fetch origin` или `git branch main origin/main`. Test берёт команду из отказа, делает Undo, и перенос проходит.
2. **`git pull origin main` не работал в ветке со своим commit-ом.** Отказ называет `git pull --no-rebase origin main`; test выполняет команду из отказа.
3. **«Discard» вместо Undo.** Отказ и страница говорят Undo, а Discard edit — только о правке, чей файл из main удалён.
4. **Ветка, влитая squash-ем и откаченная в main.** После pull остаётся версия ветки. Это записано в `docs/features/projects.md` вместе с командой,
   которая берёт версию main, и закреплено test-ом.
5. **Два merge base.** Test, в котором одна версия main известна только первому, другая только второму; оба mutant-а («только первый», «только последний») красные.
