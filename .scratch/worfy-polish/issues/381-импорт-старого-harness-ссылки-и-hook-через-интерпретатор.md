# 381 — Импорт старого Harness: ссылки, `~/.claude` как symlink и hook через интерпретатор

Type: task
Status: done 2026-12-24T08:16Z
PR: #3379
Branch: worfy-polish/381
Blocked by: None — can start immediately
Source: чтение кода 2026-12-24 (области, до которых не дошли прошлые проверки), подтверждено test-ами

Кто: агент. Глубина review — `medium`: код двигает файлы человека.

## Что происходит

Касается тех, у кого в `~/.claude` остался старый Harness.

1. **Относительный symlink теряется, а откат говорит, что вернул всё.** `~/.claude/agents/implementer.md` ведёт на `../../dotfiles/implementer.md` (так
   делает `stow`). Копия ссылки в backup никуда не ведёт, `existsSync` даёт false, и путь выпадает из `manifest.claude`
   (`src/main/harness/migrate/apply.ts`, сразу после копирования). `node restore.mjs` заканчивается с exit 0, ссылки нет. То же после переноса, который
   упал сам. В `restore.ts` та же проверка `existsSync(entry.source)`.
2. **`~/.claude` сам symlink: перенос не начинается никогда**, и причина названа неверно: «~/.claude changed since the form was opened: open it again».
   Форма строит план по исходному пути, `apply` — по `realpath`, поэтому строки hooks с `$HOME/.claude/…` исчезают и набор id не сходится.
3. **Hook через интерпретатор остаётся и запускает удалённый файл.** При `bash $HOME/.claude/hooks/session-start.sh` форма показывает файл с «Remove», а
   строки hook нет: `commandTarget` (`plan.ts`) смотрит только на первое слово команды. После переноса hook падает при каждом срабатывании.

## Что делаем

- Наличие копии и источника проверяется по самой ссылке (`lstat`), а не по тому, куда она ведёт, и в `apply`, и в `restore`, и в откате упавшего переноса.
- План `apply` совпадает с планом формы, когда `~/.claude` — symlink; запись по-прежнему идёт по настоящему пути, защита от выхода за папку остаётся.
- Команда hook-а, которая запускает файл Harness через интерпретатор (`bash`, `sh`, `zsh`, `node`, `python3`, также с путём и с ключами перед файлом),
  получает строку в форме, как прямая. Команда, которую не удаётся разобрать, но в которой назван удаляемый файл, даёт уже существующий отказ «the hook …
  runs …, which would be removed».
- Файл человека, который только упоминает такой путь в аргументе, сам не удаляется.

## Готово, когда

- [x] Test на каждый из трёх пунктов, красный без исправления; для ссылок — перенос с откатом и упавший перенос.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/harness-migrate-hook-command.test.ts test/contract/harness-migrate-links.test.ts test/contract/harness-migrate-interpreter.test.ts --repeats 9` exit 0; 22 test-а красные на прежнем коде · mac - · bef433f1ce50f1108840c5062a983f0f5701e1c5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/harness-migrate-hook-command.test.ts test/contract/harness-migrate-links.test.ts test/contract/harness-migrate-interpreter.test.ts --repeats 9` exit 0 · mac - · 94d3030432b68b6cae60063ccad74840264d0454
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/harness-migrate-hook-command.test.ts test/contract/harness-migrate-interpreter.test.ts --repeats 9` exit 0 · mac - · d8be1bca006530e20c0255e5da61ebde7f58e974
- [x] Прежние test-ы переноса и отката зелёные, абсолютная ссылка среди них.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-migrate test/unit/harness-migrate test/unit/remove-tree-copies.test.ts` exit 0 · mac - · bef433f1ce50f1108840c5062a983f0f5701e1c5
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-migrate test/unit/harness-migrat test/unit/remove-tree-copies.test.ts` exit 0 · mac - · 94d3030432b68b6cae60063ccad74840264d0454
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/harness-migrate test/unit/harness-migrat test/unit/remove-tree-copies.test.ts` exit 0 · mac - · d8be1bca006530e20c0255e5da61ebde7f58e974
- [x] Mutant-ы красные. Документы, где поведение описано, говорят то же.
  - evidence: test-run pass · 35 mutant-ов, все красные; `node scripts/check-feature-docs.mjs` exit 0 · mac - · bef433f1ce50f1108840c5062a983f0f5701e1c5
  - evidence: test-run pass · 55 mutant-ов, все красные; `node scripts/check-feature-docs.mjs` exit 0 · mac - · 94d3030432b68b6cae60063ccad74840264d0454
  - evidence: test-run pass · 11 mutant-ов раунда 2, все красные; `node scripts/check-feature-docs.mjs` exit 0 · mac - · d8be1bca006530e20c0255e5da61ebde7f58e974
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3376 · - - · 96b43947aa7cc59a4ce6dd79190d600478ffa16e

## Где в коде

- `src/main/harness/migrate/apply.ts`, `restore.ts`, `plan.ts`
- `src/main/ipc/harness-migration.ts`

## Итог

- **Ссылки.** Перенос, откат упавшего переноса и `restore.mjs` смотрят на саму ссылку (`lstat`). Одной замены проверки не хватало: `cpSync` на
  ссылке, которая никуда не ведёт, падает с ENOENT, и `restore.mjs` останавливался бы на середине. Поэтому такую ссылку создаёт заново
  `copyAsIs` — она есть и в `apply.ts`, и в тексте `restore.mjs`, без import-ов приложения. Формат `manifest.json` прежний; в старом backup-е лежит свой
  `restore.mjs`, его правка не касается.
- **`~/.claude` — symlink.** `apply` строит план по тому же написанию пути, что форма, и этим же написанием переписывает пути в Profile-ах, как
  показал diff формы. Запись и проверка `under` — по-прежнему по настоящей папке. Hook, в котором написан настоящий путь, тоже получает строку.
- **Hook через интерпретатор.** Разбор — в новом файле `src/main/harness/migrate/hook-command.ts`: `bash`, `sh`, `dash`, `zsh`, `node`, `python`, `python3`, с путём и с
  ключами перед файлом. Скрипты qmd через интерпретатор уходят вместе со строкой qmd.
- **Не разобрали** (`bash -c`, `env`, `timeout`, `bun`, `uv`, `cd … &&`, программа вне домашней папки), а удаляемый файл назван: в форме строка только с «Keep» и причиной, Move даёт
  прежний отказ «the hook … runs …, which would be removed». Человек оставляет файл или правит hook сам.
- **Свой script человека с таким путём в аргументе** строки не получает, остаётся и переносу не мешает. Если этот script сам запускает файл из
  аргумента, после переноса он его не найдёт: так решено по третьему пункту «Что делаем».
- Попутно: оставленный hook, который запускает два файла Harness, теперь даёт отказ и тогда, когда удаляется только второй.

22 test-а красные на прежнем коде. 35 mutant-ов первого раунда, все красные. gate fast не запускался: полный run делает CI. Windows здесь не проверялась.

Осталось вне тикета: Gate registry `gate/config.json`, которая сама относительная ссылка, переезжает той же строкой и на новом месте никуда не ведёт, а
перенос говорит, что закончен. Так было и раньше; откат её возвращает.

### Раунд 1 review

- **Команда человека рядом с файлом Harness** (`bash …/stop.sh && ~/bin/mine.sh`, в любом порядке, через `;`, `|`, `&` или `$(…)`): строка hook-а теперь начинается с «Keep», и в ней
  сказано, что Remove уносит всю команду. С выбором по умолчанию Move отвечает отказом и называет три выхода: оставить файл, убрать hook или поправить команду в `settings.json`.
- Хвост, который сам ничего не делает (`|| true`, `; exit 0`, `&`, redirect), и проверка `[ -x … ] &&` не считаются: строка, как раньше, начинается с «Remove».
- **Hook qmd с командой человека** не часть строки qmd, а своя строка в «Hooks in settings.json» по тем же правилам. Это самый маленький способ: строка qmd в форме одна на
  группу и выбрать в ней часть нельзя, а строка hook-а, причина и отказ уже есть.
- `;`, `|` и `&` вплотную к пути читаются так же, как с пробелом: команда сначала делится на отдельные, потом читается каждая.
- `bun`, `deno`, `uv`, `timeout`, `env` и другие программы, которые запускают свой аргумент, не считаются script-ом человека и в домашней папке: строка только с «Keep».
- Test-ы на три выживших mutant-а; `treeOf` пишет текст ссылки. 55 mutant-ов нового кода и прежних, что ещё применимы, все красные.

### Раунд 2 review

VERIFIED; закрыты четыре мелочи. Hook, который грузит ещё один файл (`node --import`, `-r`), начинается с «Keep». Комментарий `#…` не читается, поэтому
апостроф в нём не прячет следующую команду; команда с `$'…'` и команда с переносом строки сразу после интерпретатора считаются непрочитанными. Test на
`~/bin/mine.sh "$(…/stop.sh)"`. 11 mutant-ов этих правок красные.
