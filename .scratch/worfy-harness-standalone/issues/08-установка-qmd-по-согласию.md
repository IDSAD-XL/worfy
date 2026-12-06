# 08 — Установка qmd по согласию без приложения; её шаг в CI job

Type: task
Status: claimed 2026-12-06T05:28Z
Branch: worfy-harness-standalone/08
Blocked by: 02, 07
Source: [spec.md](../spec.md), «Ticket-ы», строка 08; «Проблема» (qmd только в приложении); «Решения по реализации»
(«qmd»); «Решения по test-ам» (contract test-ы, шаги в CI job); истории 5, 6; «Волны», Wave 2

Кто: агент. Глубина ревью — `medium`.

До старта: trail этого Ticket-а получает `.github/workflows/ci.yml` отдельным docs PR-ом с отметкой `owner` (кнопка
«Allow verification change»): workflow CI — путь проверок, без такой записи его Subagent-у править нельзя, и `land` PR
не вольёт.

## Что происходит

- qmd (локальный поиск по документам Project-а) ставит только приложение: `src/main/harness/qmd.ts:10-25`, версия
  закреплена, файл согласия на скачивание моделей. `harness/skills/qmd/SKILL.md:56-64` говорит агенту, что qmd ставит
  worfy.
- Collections Harness уже добавляет сам: `harness/bin/qmd-collections`.
- Ticket 07 даёт скрипт проверки машины; Ticket 02 — CI job.
- Ticket-ы, которые пишут в `~/.claude`, проверяются в песочнице: `HOME` и `CLAUDE_CONFIG_DIR` во временной папке.

## Что строить

1. **Установка qmd** скриптом `machine-check` или соседним — только после вопроса о скачивании моделей: закреплённая
   версия (та же, что в приложении), файл согласия, collections через `qmd-collections`.
2. **Без согласия** Harness работает на grep и прямо говорит, что поиск идёт grep-ом; `harness/skills/qmd/SKILL.md`
   больше не говорит, что qmd ставит только worfy.
3. **Шаг в CI job** Ticket-а 02: установка без скачивания моделей и проверка, что без qmd Harness отвечает grep-ом.

## Где в коде

- `harness/bin/qmd-install` — новый скрипт установки (или раздел `harness/bin/machine-check`)
- `harness/bin/qmd-collections` — collections
- `harness/lib/qmd-common.cjs` — общий код qmd
- `harness/skills/qmd/SKILL.md` — кто ставит qmd
- `src/main/harness/qmd.ts` — закреплённая версия и файл согласия приложения
- `harness/bin/tests/qmd.test.sh`, `harness/bin/tests/qmd-collections.test.sh` — новые случаи
- `.github/workflows/ci.yml` — шаг qmd в CI job «Harness без приложения» Ticket-а 02 (путь проверок: PR ждёт
  отметку `owner`, кнопка «Allow verification change»)

## Готово, когда

- [ ] Shell test в песочнице: без согласия qmd не ставится и модели не качаются; с согласием ставится закреплённая
      версия, пишется файл согласия, collections добавлены. Test не запускает настоящий qmd
      (`harness/bin/tests/no-real-qmd.sh`).
- [ ] Shell test: без qmd поиск Harness идёт grep-ом и говорит об этом.
- [ ] Шаг qmd в CI job «Harness без приложения» зелёный на Linux, macOS и Windows.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
