# 416 — Перенос Full ↔ Silent: отставший checkout, commit вне main и несохранённые правки не прячут Tickets

Type: task
Status: claimed 2026-12-25T00:59Z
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

- [ ] Test-ы на каждый пункт, красные без исправления; для пункта 1 также squash-merge, свои commit-ы поверх main, чужая ветка, нет `origin`, `local-green`, файл удалён в main. Отказ ничего не пишет на диск и не делает commit-ов.
- [ ] Прежние test-ы переноса, Profile и правок Epic зелёные, mutant-ы красные. `docs/features` о режимах говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/lib/workflow-move.cjs` — `planMove`
- `src/main/ipc/profile-edit.ts` — `profileEdit.move`
- `src/main/ipc/epic.ts` — `unsavedEdits`
- `src/main/workflow/main-ref.ts` — какую main читает окно
- `src/renderer/projects/EditProfile.tsx` — `move`
