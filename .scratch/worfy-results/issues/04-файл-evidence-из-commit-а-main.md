# 04: Файл Evidence из того же commit-а main, что и его строка

Type: task
Status: done 2026-12-05T14:45Z
PR: #2669
Branch: worfy-results/04
Blocked by: 01
Source: [spec.md](../spec.md), «Ticket-ы», 04; «Проблема» («Новейшие скриншоты могут не открыться»); «Решение», 4;
«Решения по реализации» («Модули» → Evidence из commit-а); «Решения по test-ам», Seam 2; решение владельца Q48;
история 8; «Заметки» (Ticket остаётся в Wave 2: он нужен Acceptance и без панели); «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Строки Evidence worfy читает из commit-а main-ветки (`src/main/workflow/reader.ts:488-506`), а сами файлы — с диска
  (`src/main/images/stores.ts:40-47`). Когда папка Project-а отстаёт от main, вместо миниатюры — «File not found».
- Сейчас этого не видно: новых картинок с отставания папки не было. После сохранения Product Session папку к main
  приводит `worfy-polish` 198 (PR #2534), но папка может отставать и по другим причинам.
- Картинки отдаёт протокол `src/main/images/protocol.ts`; миниатюры и просмотр — `src/renderer/canvas/nodes/EvidencePreview.tsx`,
  `src/renderer/canvas/nodes/EvidenceMatrix.tsx`, вид Acceptance.

## Что строить

1. Адрес файла Evidence несёт commit, из которого прочитана его строка; байты берутся из git objects этого commit-а
   отдельным процессом.
2. В Silent mode и там, где worfy и сейчас читает папку (ADR-0107), — с диска, как раньше.
3. Перемотка клипа остаётся.
4. Это работает в матрице Evidence, в Acceptance и (потом) в Results.

## Где в коде

- `src/main/images/stores.ts`, `src/main/images/protocol.ts`, `src/main/ipc/images.ts`
- `src/main/workflow/reader.ts`, `src/shared/workflow/evidence.ts`
- `src/renderer/canvas/nodes/evidence-files.ts`, `src/renderer/canvas/nodes/EvidencePreview.tsx`,
  `src/renderer/canvas/nodes/EvidenceMatrix.tsx`, `src/renderer/acceptance/AcceptanceView.tsx`
- `test/contract/image-protocol.test.ts`, `test/contract/evidence-from-commit.test.ts` (новый)
- `.github/workflows/ci.yml` — по тексту Ticket-а

## Готово, когда

- [ ] Contract test: папка Project-а отстаёт от main, строка Evidence из main — скриншот открывается, байты из commit-а
      строки; «File not found» нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/evidence-from-commit.test.ts` exit 0 · mac - · 4d9c26fd2363ef30645a8a669b437d890da65669
  - evidence: review pass · PR #2669 · - - · 4f2a69c9f72409548d52e828c2222b8e302ba925
- [ ] Contract test: клип из commit-а перематывается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/evidence-from-commit.test.ts` exit 0 · mac - · 4d9c26fd2363ef30645a8a669b437d890da65669
  - evidence: review pass · PR #2669 · - - · 4f2a69c9f72409548d52e828c2222b8e302ba925
- [ ] Contract test: Silent mode — файл с диска, как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/evidence-from-commit.test.ts` exit 0 · mac - · 4d9c26fd2363ef30645a8a669b437d890da65669
  - evidence: review pass · PR #2669 · - - · 4f2a69c9f72409548d52e828c2222b8e302ba925
- [ ] Чтение git objects идёт отдельным процессом; в репозиторий Project-а ничего не записано (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/evidence-from-commit.test.ts` exit 0 · mac - · 4d9c26fd2363ef30645a8a669b437d890da65669
  - evidence: review pass · PR #2669 · - - · 4f2a69c9f72409548d52e828c2222b8e302ba925
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47508466143/job/145643352245 · ci - · 4f2a69c9f72409548d52e828c2222b8e302ba925

## Итог

Файл Evidence берётся из того же commit-а main, что и его строка (ADR-0120, пункт 5).

- **Адрес** — `evidenceFileAt` в `src/shared/workflow/evidence.ts`: адрес store `evidence-<project label>` и
  `?commit=<sha>`, когда строки прочитаны из main-ветки. Какой это commit, говорит `evidenceCommitOf`: `source.sha`
  модели, если у её источника есть `ref`; для модели из папки (Silent mode, корень Ticket-ов вне git, main-ветка не
  разрешилась) — null, адрес без commit-а, файл с диска.
- **Разбор адреса** — `parseImageUrl` в `src/main/images/protocol.ts` читает `commit`: только полный SHA (40 или 64
  hex). Иное значение, два `commit` — 404. Store без `committed` (картинки сообщений, Canvas) отдаёт файл, как раньше.
- **Байты commit-а** — `committedFile` в `src/main/images/stores.ts`: `git ls-tree -z -l` одного пути в
  `<sha>^{commit}` и `git cat-file blob <oid>` — два отдельных процесса git с окружением `evidenceGitEnv`: `gitEnv`
  (без prompt-а и optional locks) и `GIT_NO_LAZY_FETCH=1`, так что partial clone не скачивает blob из `origin`. Ссылка (mode 120000), submodule, нет файла, нет commit-а — 404; файл больше 8 MB — 413, байты не
  читаются. Имя проверяется теми же правилами store (`EVIDENCE_FILE_PATTERN`, части без `..`, расширения).
- **Где читается commit** — `evidenceImageStore`: только когда `resolveSource` Project-а даёт main-ветку (`ref`);
  иначе `committed` отвечает null и файл берётся с диска, как раньше.
- **Перемотка клипа** — общая часть ответа с Range вынесена в `rangedResponse`: клип с диска и клип из commit-а
  отвечают 206 и `Content-Range` одинаково.
- **Окно** — `EvidenceMatrix` получает `commit`; его передают `TicketEvidence` (focus mode) и `ItemPane` вида Acceptance
  из `model.source`. `EvidencePreview` строит адрес скриншота, клипа и contact sheet через `evidenceFileAt`; ключ превью
  включает commit, чтобы «File not found» прошлого commit-а не оставался.
- Feature page `docs/features/evidence.md` — абзац «The file comes from the same commit as its line» и строки таблиц.
- Tests: `test/contract/evidence-from-commit.test.ts` (новый, настоящий git-репозиторий, папка отстаёт от
  `origin/main`), случай `?commit=` в `test/contract/image-protocol.test.ts`, адрес с commit-ом в
  `test/unit/evidence-matrix.test.tsx` и `test/unit/acceptance-view.test.tsx`. Новый contract test был красным до кода
  (7 из 7).
- Mutant-ы (6), все красные: проверка «main-ветка» обращена; Range клипа из commit-а читает с начала файла; ссылка в
  commit-е не отклоняется; Acceptance не передаёт commit; `evidenceCommitOf` берёт sha модели из папки; contact sheet
  без commit-а.
- Второй круг (ревью PR #2669): `TicketEvidence` (focus mode) без commit-а — новый unit test в
  `test/unit/evidence-matrix.test.tsx`, mutant красный; `COMMIT_SHA` — ровно 40 или 64 hex (41–63 git прочёл бы как
  имя ref), test с 41 и 63 hex красный до правки; `GIT_NO_LAZY_FETCH=1` для `ls-tree` и `cat-file` — contract test на
  настоящем partial clone (`--filter=blob:none` через `file://`) был красным (200, blob скачан), mutant-ы без переменной у
  каждого из двух процессов красные.

Решено по ходу, где Ticket и spec молчат:

- Commit в адресе — параметр запроса `?commit=`, а не часть имени файла или host: имя store и имя файла остаются
  прежними, старые адреса без commit-а работают как раньше.
- Commit из адреса не сверяется с текущим commit-ом main: строка могла быть прочитана до того, как main сдвинулся, и её
  файл в том commit-е по-прежнему верен. Читается только путь под корнем Ticket-ов, который отдаёт store.
- Каждый запрос читает файл из git заново (два процесса, до 8 MB) — в коде помечено `shortcut:`; кэш по blob-у — если
  перемотка клипа из main окажется медленной.
- `.github/workflows/ci.yml` не менялся: новый contract test идёт в общем наборе shard-ов, правка CI ему не нужна.
- Пункт 5 («Готово, когда»): `pnpm lint` и `pnpm typecheck` — exit 0 локально; `pnpm test` целиком и `ci-ok` — на CI
  (gate fast по брифу не запускался: Mac занят eval-ом).
