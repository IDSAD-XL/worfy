# 380 — Перенос между Full mode и Silent mode не бросает файлы, которые git игнорирует

Type: task
Status: done 2026-12-24T08:16Z
PR: #3379
Branch: worfy-polish/380
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24 (области, до которых не дошли прошлые проверки), подтверждено test-ом

Кто: агент. Глубина review — `medium`: код двигает файлы человека.

## Что происходит

«Move to Silent mode…» и обратный перенос берут только файлы из `git ls-files` (`harness/lib/workflow-move.cjs`, `trackedFiles`). Проверка чистоты
(`git status --porcelain --untracked-files=all`) игнорируемых файлов не показывает.

1. `.scratch/` стоит в `.gitignore` репозитория без remote, Tickets видны в окне. После «Move files» форма говорит «Moved to Silent mode: 2 files», а
   список Tickets пуст: файлы остались в репозитории, где worfy их больше не читает. То же с `evidence/*.png` при `*.png` в `.gitignore`: Ticket уехал,
   снимок остался.
2. Игнорируемый `.scratch/.DS_Store`, оставшийся на другой стороне, блокирует возврат: «.scratch is already in the repository: nothing is moved over it».

## Что делаем

- План переноса находит под путями workflow файлы, которые git игнорирует, и отказывает до первой записи. Отказ называет файлы (первые несколько и
  число остальных) и говорит, что сделать: добавить их в git (`git add -f`) или убрать из этой папки. То же в обе стороны.
- Служебные файлы системы (`.DS_Store`, `Thumbs.db`, `desktop.ini`) не считаются: они не останавливают перенос с этой стороны и не считаются занятым
  местом на другой. Папка, в которой кроме них ничего нет, свободна. Сами эти файлы перенос не удаляет, если этого можно не делать.
- Откат и marker (`.move-in-progress.json`) работают как прежде, если в папке на другой стороне лежал такой файл.

## Готово, когда

- [x] Test на оба случая и на обратную сторону, красный без исправления: отказ до первой записи, с именами файлов.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts --repeats 9` exit 0; без исправления 10 из 21 красные · mac - · 7381d7d95a7799bffffa884874353ec319668dcd
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-move.test.ts --repeats 9` exit 0 · mac - · 9f5a313089909b9b9b8c4f33648948185eff1f37
- [x] Прежние test-ы переноса зелёные; остановка на полпути с `.DS_Store` на другой стороне откатывается.
  - evidence: test-run pass · `bash harness/bin/tests/profile-set-move.test.sh` exit 0 · mac - · 7381d7d95a7799bffffa884874353ec319668dcd
  - evidence: test-run pass · `bash harness/bin/tests/profile-set-move-recover.test.sh` exit 0 · mac - · 7381d7d95a7799bffffa884874353ec319668dcd
  - evidence: test-run pass · `bash harness/bin/tests/profile-set-move.test.sh` exit 0; `bash harness/bin/tests/profile-set-move-recover.test.sh` exit 0 · mac - · 9f5a313089909b9b9b8c4f33648948185eff1f37
- [x] Mutant-ы красные. `docs/features/projects.md` называет новый отказ в списке причин.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0; 20 mutant-ов, все красные · mac - · 7381d7d95a7799bffffa884874353ec319668dcd
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0; ещё 20 mutant-ов, все красные · mac - · 9f5a313089909b9b9b8c4f33648948185eff1f37
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3378 · - - · 96b43947aa7cc59a4ce6dd79190d600478ffa16e

## Где в коде

- `harness/lib/workflow-move.cjs` (`trackedFiles`, `planMove`)
- `docs/features/projects.md`

## Итог

План переноса спрашивает у git, какие файлы под путями workflow он игнорирует, и отказывает до первой записи, в обе стороны. Отказ называет
первые пять файлов и число остальных и говорит, что сделать: `git add -f` и commit или убрать их оттуда.

- **Служебные файлы** (`.DS_Store`, `Thumbs.db`, `desktop.ini`, регистр не важен) не останавливают перенос, игнорируются они или просто не в git, и
  не занимают место. Папка, где кроме них ничего нет, свободна; то же для новой Workflow folder. Перенос их не трогает и в свой commit не берёт.
- **Служебный файл в git** едет, как любой другой. Если на новом месте уже лежит файл с тем же именем, перенос отказывает и называет его: запись
  поверх потеряла бы этот файл, а откат его удалил бы. Это единственный случай, когда такой файл останавливает перенос.
- **Откат и marker.** Новый `.DS_Store` на любой стороне после обрыва больше не «чужое изменение», откат идёт и оставляет его на месте. Исключение то
  же: файл на месте уехавшего. Формат marker-а прежний.
- Ссылка на новом месте считается занятым местом, даже если ведёт в пустую папку.

Что стоит знать:

- Пустая папка на другой стороне теперь тоже свободна. Откат её удаляет: файлов в ней не было.
- Игнорируемый `node_modules` внутри `.scratch/` тоже остановит перенос: его надо убрать оттуда.
- Часть файлов пути в git под `docs/adr`, часть под `docs/ADR`: перенос видит первые и про вторые молчит. Отказ есть, только когда под именем из
  Profile нет ни одного.

20 mutant-ов в первой версии и 20 после review, все красные. gate fast не запускался: полный run делает CI. На Windows здесь не проверялось.

### Раунд 1 review

VERIFIED, пять мелочей закрыты.

- **Откат после обрыва не пишет поверх нового файла человека.** `.scratch/` в `.gitignore`, файлы добавлены через `git add -f`: `git status` о новом
  файле на месте уехавшего молчал, и откат его терял. Теперь перенос смотрит на диск: стоит что-то на месте убранного файла (сам файл, служебный
  тоже, или файл либо ссылка вместо папки) — отказ с именем, marker остаётся.
- **Путь, под которым git ничего не числит**, хотя файлы там есть (`docs/ADR` в git при `docs/adr` в Profile, игнорируемая ссылка `docs`), — отказ с
  именем пути, а не «moved».
- **Чужой репозиторий внутри** (`.scratch/clone/`): отказ советует только убрать папку, `git add -f` его не добавит.
- Test-ы для выживших mutant-ов: `.git/info/exclude`, `docs/product`, `Desktop.ini` в другом регистре, `--literal-pathspecs`, ссылка в никуда.
- Причины отказа названы в шапке `harness/bin/profile-set`, `harness/profiles/README.md` и guide (`en.json`, `ru.json`).
