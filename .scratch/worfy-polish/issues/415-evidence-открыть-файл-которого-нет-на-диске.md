# 415 — Evidence: «Open in default app» говорит, почему не открыл, а новый commit не закрывает скриншот

Type: task
Status: done 2026-12-25T01:29Z
PR: #3424
Branch: worfy-polish/415
Blocked by: 406
Source: scan 2026-12-25 (картинки, Evidence, approvals Codex), дефекты 2, 3 и 4; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

1. Превью в матрице Evidence показывает файл из commit-а main, а «Open in default app» и ссылка строки открывают файл с диска. Когда папка Project-а отстала от main, файла там нет: overlay закрывается, и больше ничего не происходит (`EvidenceMatrix.tsx`, `openFile`: отказ уходит в `console.error`). Если на диске лежит старая версия, открывается она.
2. Commit входит в `key` превью. Любой новый commit в main создаёт превью заново: открытый скриншот закрывается, клип начинается сначала, хотя файл тот же.
3. Картинка Card, снятая в момент, когда плитка ушла с экрана, сохраняется, но список об этом не узнаёт (`card-pictures.ts`, `capture`): плитка стоит без картинки до следующего события.

Red test-ы: `scans/pictures/zz-probe-pic-evidence.test.tsx` и `zz-probe-pic-cards.test.ts` в папке Orchestrator-а.

## Что делаем

- Отказ открыть файл виден: toast с причиной простыми словами. Для файла, которого нет в папке Project-а, — что папка отстала от main и нужен pull.
- Если превью показано из commit-а, а файл на диске другой, человек не должен получить старую версию молча. Выбери простое: сказать об этом тем же toast-ом. Копию файла из commit-а на диск не пишем.
- Новый commit не трогает открытый overlay и играющий клип, если файл загружен. После «File not found» новый commit по-прежнему даёт превью ещё одну попытку (worfy-results 04): это поведение остаётся под test-ом.
- Файл в новом commit-е изменился: превью берёт его при следующем открытии матрицы или после закрытия overlay; выбери одно и запиши в docs.
- Сохранённая картинка Card всегда сообщается списку, даже если плитка уже ушла.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/evidence-matrix.test.tsx test/contract/card-pictures.test.ts test/contract/evidence-from-commit.test.ts --repeats 9 -t "ticket 415"` exit 0 · mac - · 22bc12a492f259ad8765098113443aa491464a82
- [x] Прежние test-ы Evidence, Results и картинок Card зелёные, mutant-ы красные. `docs/features/evidence.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs evidence card-pictures results image acceptance epic-overview shell link-access ipc` exit 0 · mac - · 22bc12a492f259ad8765098113443aa491464a82
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3418 · - - · 710cf4cf1cbfa3bb5005262c278f0615d8800ac1

## Где в коде

- `src/renderer/canvas/nodes/EvidenceMatrix.tsx` — `openFile`, `preview`
- `src/renderer/canvas/nodes/EvidencePreview.tsx`
- `src/main/results/card-pictures.ts` — `capture`, `keep`

## Итог

- **Отказ виден.** «Open in default app» и ссылка строки показывают toast. Файла нет в папке: «12-shot.png is not in the Project folder, which seems to lag behind the main branch. Pull the
  main branch there, then open the file again». Другой отказ назван своей причиной. Если Ticket-ы читаются из папки, совета про pull нет: только «is not in the Project folder».
- **Другая версия на диске.** Файл открывается, и toast говорит, что он отличается от показанного. Сравнивает main по байтам: окно читать эти файлы не может. Для этого появился канал
  `images.differsOnDisk`. На диск ничего не пишется.
- **Новый commit.** Открытый скриншот не закрывается, клип не начинается заново. Мешал не только commit в `key`: строки стояли под номером строки файла, и Evidence, добавленная выше,
  тоже закрывала overlay. После «File not found» новый commit по-прежнему даёт ещё одну попытку.
- **Картинка Card.** О сохранённой картинке список узнаёт всегда, один раз.

Что решено и что стоит знать:

- Файл, изменённый новым commit-ом, превью берёт при следующем открытии матрицы. Contact sheet открывается отдельно и всегда берётся из последнего commit-а.
- Toast стоит, пока его не закроют: в этот момент поверх окна уже другая программа, и сообщение на 4 секунды человек бы не увидел. Следующее открытие файла его убирает.
- Кроме файлов из «Где в коде» изменены `src/main/images/protocol.ts`, `src/main/ipc/images.ts`, `src/shared/ipc/images.ts` (сравнение) и `src/main/ipc/shell.ts`, `src/shared/ipc/shell.ts`
  (слова «does not exist» стали общей константой, по ним окно узнаёт отсутствие файла).
- «Отстала от main» — предположение: файл могли и удалить. Поэтому в тексте «seems to».

Проверено: новые test-ы красные без исправления, 23 mutant-а красные; ещё одно условие mutant показал лишним, оно убрано. 99 файлов test-ов вокруг Evidence, Results, картинок, Acceptance и IPC
зелёные. gate fast не запускался: полный run делает CI. Не проверялись окно Electron, e2e и Windows.

**Раунд 1 (REJECTED, одно med и три low).**

- Toast больше не показывает имя канала и id: удалённый Project назван «the Project is no longer in worfy». Fake в test-ах отвечает через `handlerFailure`, как main.
- Ссылка строки сравнивает диск с тем файлом, который показывает превью, а не с файлом последнего commit-а.
- Contact sheet, закрытый из-за отказа клипа, не открывается сам при следующем commit-е.
- Строка различается по виду и ref, а не по месту: Evidence, добавленная выше в том же пункте, не закрывает скриншот.
- 4 test-а красные без исправления, 5 mutant-ов красные. Прогнаны только изменённые test-ы, typecheck и lint изменённых файлов.
