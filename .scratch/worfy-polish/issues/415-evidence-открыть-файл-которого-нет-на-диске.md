# 415 — Evidence: «Open in default app» говорит, почему не открыл, а новый commit не закрывает скриншот

Type: task
Status: claimed 2026-12-24T23:48Z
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

- [ ] Test-ы на каждый пункт, красные без исправления.
- [ ] Прежние test-ы Evidence, Results и картинок Card зелёные, mutant-ы красные. `docs/features/evidence.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/canvas/nodes/EvidenceMatrix.tsx` — `openFile`, `preview`
- `src/renderer/canvas/nodes/EvidencePreview.tsx`
- `src/main/results/card-pictures.ts` — `capture`, `keep`
