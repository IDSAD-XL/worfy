# 04: Файл Evidence из того же commit-а main, что и его строка

Type: task
Status: claimed 2026-12-05T09:49Z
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
- [ ] Contract test: клип из commit-а перематывается.
- [ ] Contract test: Silent mode — файл с диска, как раньше.
- [ ] Чтение git objects идёт отдельным процессом; в репозиторий Project-а ничего не записано (test).
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
