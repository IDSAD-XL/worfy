# 75 — Resume в read-only view Session, которую запускал worfy

Type: bug
Status: done 2026-11-29T05:27Z
PR: #1723
Branch: worfy-polish/75
Blocked by: —
Source: владелец 2026-11-09, Mac Stable: после перезапуска worfy Product Session, которую запускал сам worfy, не
работает; открытая из sidebar, она показана read-only со строкой «Read-only: started in terminal» и без способа
продолжить. Владелец решил, что Session потеряна. Строки перечитаны по main `6294e18ae`.

## Что происходит

Session Node, которую запускал worfy, хранит в data `origin: 'worfy'`, Vendor, `sessionId` и, у Product Session,
`kind: 'product'`. После перезапуска worfy процесса этой Session нет. Строка sidebar и двойной клик по Node открывают
её в Session view read-only (`nodeSession` в `src/renderer/session/navigation.ts`), то есть
`src/renderer/session/ExternalSessionPanel.tsx`. Панель написана для Session, запущенной вне worfy: всё, что не Claude
desktop, она называет terminal, и внизу пишет «Read-only: started in terminal». Это неправда, и кнопки Resume нет.

Сам Node на Canvas Resume предлагает (`src/renderer/canvas/nodes/SessionNode.tsx`), а `sessions.resume`
(`src/main/agent/node-sessions.ts`, `resume`) продолжает Session на Node, который её называет, с его Vendor и kind.

## Что делаем

- Панель находит Session Node worfy этой Session: Node с id из навигации, если его data — worfy и называет эту
  Session, иначе любой Session Node worfy в Layout Project-а, который её называет (палитра, notification и Work track
  открывают Session по id `session:<sessionId>`).
- Если такой Node есть и worfy эту Session сейчас не запускает, строка внизу — «Not running — Resume to continue», рядом
  кнопка Resume. В заголовке вместо «terminal · <cwd>» — «worfy · <cwd>».
- Resume вызывает `sessions.resume` с id Session — тот же путь, что у строки History и у Codex-Node: main сам находит Node,
  проверяет правило Resume (`src/main/agent/resume.ts`) и запускает Session с Vendor и kind Node. Product Session
  остаётся Product Session.
- Успех: Session view переходит на live view этого Node (`openSession` без `external`).
- Отказ (живой процесс держит transcript, нет transcript, папки нет): текст отказа main показан в строке, кнопка
  остаётся.
- На read-only экране (Linked machine с доступом только на чтение) Resume неактивна, с причиной, как на Node.
- Session, запущенная в terminal или в Claude desktop, и transcript Subagent-а — прежние строки.

## Готово, когда

- [ ] Session Node worfy, не запущенный, в Session view: строка «Not running — Resume to continue» и кнопка Resume.
  - evidence: test-run pass · `pnpm test test/unit/session-read-only-resume.test.tsx` exit 0 · mac - · c635b902bc8d9d14b7dd3c2f1e5fa4f41ebc76f8
  - evidence: test-run pass · `pnpm test:e2e test/e2e/new-product-session.spec.ts test/e2e/external-session.spec.ts test/e2e/session-picker.spec.ts test/e2e/subagent-tree.spec.ts` exit 0 · mac - · c635b902bc8d9d14b7dd3c2f1e5fa4f41ebc76f8
- [ ] Resume вызывает `sessions.resume` с `projectId` и id Session; при успехе view становится live view Node.
  - evidence: test-run pass · `pnpm test test/unit/session-read-only-resume.test.tsx` exit 0 · mac - · c635b902bc8d9d14b7dd3c2f1e5fa4f41ebc76f8
  - evidence: test-run pass · `pnpm test:e2e test/e2e/new-product-session.spec.ts test/e2e/external-session.spec.ts test/e2e/session-picker.spec.ts test/e2e/subagent-tree.spec.ts` exit 0 · mac - · c635b902bc8d9d14b7dd3c2f1e5fa4f41ebc76f8
- [ ] Отказ main виден в view.
  - evidence: test-run pass · `pnpm test test/unit/session-read-only-resume.test.tsx` exit 0 · mac - · c635b902bc8d9d14b7dd3c2f1e5fa4f41ebc76f8
- [ ] Session из terminal и из Claude desktop — прежние строки «Read-only: started in terminal» и «… in Claude desktop».
  - evidence: test-run pass · `pnpm test test/unit/session-read-only-resume.test.tsx` exit 0 · mac - · c635b902bc8d9d14b7dd3c2f1e5fa4f41ebc76f8
  - evidence: test-run pass · `pnpm test:e2e test/e2e/new-product-session.spec.ts test/e2e/external-session.spec.ts test/e2e/session-picker.spec.ts test/e2e/subagent-tree.spec.ts` exit 0 · mac - · c635b902bc8d9d14b7dd3c2f1e5fa4f41ebc76f8
- [ ] Страница `docs/features/transcripts-and-usage.md` (и перевод в `docs/features/ru/`) говорит об этом.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · c635b902bc8d9d14b7dd3c2f1e5fa4f41ebc76f8

Шаги приёмки владельца — из `.scratch/owner-acceptance-guides.md` (перенесены 2026-11-24, `worfy-acceptance` 08): подготовка Orchestrator-а — пункты без метки, шаги владельца — пункты с меткой, по одному на шаг.

- [ ] Orchestrator: через CDP откроет в `worfy-sandbox` Product Session (как в жалобе), отправит сообщение с условным
      словом и дождётся ответа.
- [ ] Orchestrator: перезапустит Stable, когда Session не в ходе (такую Session перезапуск не продолжает сам).
- [ ] Orchestrator: сверит через CDP, что Session из terminal по-прежнему пишет «Read-only: started in terminal».
- [x] (вручную) Сделай: в sidebar, раздел Sessions, щёлкни строку этой Product Session → Должно быть: Session view; в
      заголовке источник «worfy · <папка>», не «terminal · …»; внизу строка «Not running — Resume to continue» и
      кнопка Resume.
  - needs: mac
  - evidence: owner-check pass · 2026-12-28: Delegated by the owner 2026-12-09 (Q4: keep only what needs the owner); checked by an agent (worfy-guided-acceptance 01), not by the owner, on 17d054100: test/unit/show-archived-node.test.tsx:322 (with the Session view open, a click on the sidebar row opens the Session read-only there; from the Canvas a click goes to its Node); test/unit/session-read-only-resume.test.tsx:144; test/e2e/new-product-session.spec.ts:101 (after a restart: source, line, Resume) green in macos-e2e of run 52197535365 (71e350647); vitest of the cited files EXIT=0 · mac dev · 17d05410052bbe5f0bfd700a0b338d8c65f0fafe
- [x] (вручную) Сделай: нажми Resume → Должно быть: на кнопке «Resuming…», потом view стал живым: внизу поле ввода,
      строки «Not running…» нет. Если Resume отказан, причина видна рядом с кнопкой — тогда назови её.
  - needs: mac stable
  - evidence: owner-check pass · 2026-12-31: все 3 норм (the three windows of the copy, trial of worfy-guided-acceptance/01) · mac stable · 38fb544d4
- [ ] (вручную) Сделай: напиши в Session «какое слово я просил запомнить?» → Должно быть: агент называет слово — это
      тот же разговор, и это всё ещё Product Session (Orchestrator сверит `kind: 'product'` у Node).
  - needs: mac stable

## Тесты

- `test/unit/session-read-only-resume.test.tsx` — новый: выбор строки (worfy не запущен → Resume; terminal; desktop;
  Subagent) и Resume, который зовёт `sessions.resume` с id Session и переходит на live view; отказ виден.
- e2e: `test/e2e/new-product-session.spec.ts` — Product Session Node, сохранённый до запуска worfy, открывается
  read-only с Resume, Resume переводит view в live, Node остаётся `kind: 'product'`.
- Прогнать e2e рядом с панелью без правок: `test/e2e/external-session.spec.ts`, `test/e2e/session-picker.spec.ts`,
  `test/e2e/subagent-tree.spec.ts`.

## Где в коде

- `src/renderer/session/ExternalSessionPanel.tsx` — строка, источник в заголовке, кнопка Resume.
- `src/renderer/session/read-only-line.ts` — новый: выбор строки и Node worfy для Session.
- `test/unit/session-read-only-resume.test.tsx` — новый.
- `test/e2e/new-product-session.spec.ts` — новый test.
- `docs/features/transcripts-and-usage.md`, `docs/features/ru/transcripts-and-usage.md` — абзац «Read-only view».
- `src/main/agent/node-sessions.ts`, `src/main/agent/resume.ts`, `src/renderer/session/navigation.ts`,
  `src/renderer/canvas/nodes/SessionNode.tsx` — только читаются.
