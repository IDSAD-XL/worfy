# Code story — mutation-2026-12-13-r4 15: evidence-check проверяет файл, который был symlink-ом

Kind: pr · Epic: mutation-2026-12-13-r4 · Ticket: 15 · PR: - · Language: ru

## 1. Что было не так

`harness/bin/evidence-check --changed` ищет личные данные в файлах корня tickets, изменённых относительно базы, и
пропускает все статусы `git diff --name-status`, кроме `A`, `M` и `T`. Прогон mutation testing убрал `st !== "T"`, и
test-ы остались зелёными: ни в одном случае файл не менял тип. С таким кодом symlink, заменённый обычным файлом с
домашним путём, проходит проверку молча.

- Требование: [Что происходит](../issues/15-evidence-check-проверяет-файл-который-был-symlink-ом.md#что-происходит)

## 2. Код, который test держит

Code: `harness/bin/evidence-check:840-841` · key lines: 841

```js
            for (const [st, rel] of entries) {
                if (st !== "A" && st !== "M" && st !== "T") continue
```

- Что делает: файл со статусом `T` (сменил тип, например symlink стал обычным файлом) идёт в проверку, как изменённый.
- Почему здесь: Ticket называет фильтр статусов (`:841`) и mutant на нём; код не менялся.
- Без него: файл, который в базе был symlink-ом, а на ветке стал обычным файлом, не читается, и личные данные в нём
  уходят в PR.
- Требование: [Что происходит](../issues/15-evidence-check-проверяет-файл-который-был-symlink-ом.md#что-происходит)
- Риски и пробелы test-ов: обратный случай (обычный файл стал symlink-ом, тоже статус `T`) идёт в ветку symlink-а
  ниже; отдельного test-а с `T` для неё нет.

## 3. Test: symlink в базе, обычный файл на ветке

Code: `harness/bin/tests/evidence-check.test.sh:345-358` · key lines: 349, 353, 355, 356

```bash
TC="$T/typechange"; mkdir -p "$TC/.scratch/ep/issues"
tg() { git -C "$TC" -c user.name=t -c user.email=t@example.com "$@"; }
tg init -q -b main
printf '../notes.md' >"$T/tc-link.txt"
tg update-index --add --cacheinfo "120000,$(tg hash-object -w "$T/tc-link.txt"),.scratch/ep/issues/01-link.md"
tg commit -q -m base
tg checkout -q -b feature
printf 'see %s\n' "$MAC_PATH" >"$TC/.scratch/ep/issues/01-link.md"
tg update-index --cacheinfo "100644,$(tg hash-object -w .scratch/ep/issues/01-link.md),.scratch/ep/issues/01-link.md"
tg commit -q -m feature
tg diff --name-status main feature >"$T/tc-status.txt"
(cd "$TC" && node "$CHECK" --changed --base main) >"$T/out-typechange.txt" 2>&1; rc=$?
[ "$rc" -eq 1 ] && grep -q '^T' "$T/tc-status.txt" && grep -qF ".scratch/ep/issues/01-link.md:1: home-path: jd…(4)" "$T/out-typechange.txt" \
    && ok "--changed: a link replaced by a file (status T) is checked -> home-path finding" \
```

- Что делает: в своём временном репозитории кладёт в базу запись режима `120000` (symlink), на ветке — обычный файл
  со stand-in домашним путём `$MAC_PATH`; требует exit 1, статус `T` в `git diff` и finding `home-path` с путём файла.
- Почему здесь: Ticket просит test после раздела 6 в своём репозитории, как `$C`, чтобы не менять число findings
  раздела 6. Обе записи индекса пишет `git update-index --cacheinfo`, а не `ln -s`: так случай идёт и в Git Bash
  на Windows без symlink-ов, без пропуска, которым пользуются случаи symlink-ов раздела 7.
- Без него: mutant «убрать `st !== "T"`» выживает — evidence-check отвечает `ok (0 files)`, exit 0.
- Требование: [Готово, когда, п. 1](../issues/15-evidence-check-проверяет-файл-который-был-symlink-ом.md#готово-когда)
- Риски и пробелы test-ов: test проверяет, что `git diff` действительно дал `T`: если git когда-нибудь покажет такую
  замену как `D` и `A`, test упадёт на этой проверке, а не пройдёт мимо фильтра. Как ведёт себя `git add` такого
  файла при `core.symlinks=false`, test не проверяет: запись пишется напрямую в индекс.

## 4. Как проверено

- `bash harness/bin/tests/evidence-check.test.sh` без mutant-ов — exit 0, passed 241, failed 0.
- Mutant «убрать `st !== "T"`» (`evidence-check:841`) — exit 1, упал новый test (`ok (0 files)`).
- Mutant «`st !== "T"` заменено на `st !== "D"`» — exit 1, упал новый test.
- Mutant «файл `T` читается целиком, как новый» (`:855`, `st !== "A" && st !== "T"`) — exit 0, выжил: для файла,
  который был symlink-ом, все строки новые, и чтение целиком находит то же.
- `pnpm typecheck` — exit 0; `pnpm lint` — exit 0.

## Проверить себя

1. Почему test пишет записи индекса через `update-index --cacheinfo`, а не создаёт symlink?
   Ответ: так база получает режим `120000` и там, где Git Bash не умеет symlink-и, и test не нужно пропускать.
   Строки: `harness/bin/tests/evidence-check.test.sh:349`
2. Зачем test проверяет статус `T` в выводе `git diff --name-status`?
   Ответ: без этого test мог бы пройти через статус `M` или `A` и не держать фильтр `st !== "T"`.
   Строки: `harness/bin/tests/evidence-check.test.sh:355-357`
