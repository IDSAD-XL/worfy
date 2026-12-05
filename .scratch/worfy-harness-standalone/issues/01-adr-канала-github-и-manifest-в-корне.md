# 01 — ADR о канале GitHub; manifest marketplace в корне репозитория, без версии в источнике

Type: task
Status: claimed 2026-12-05T10:05Z
Branch: worfy-harness-standalone/01
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 01; «Решения по реализации» («Канал установки», «Версии в источнике
нет», «Обновление руками»); «Решения по test-ам» (шаг Ticket-а 01 в CI job); «Риски» (manifest в корне, установка из
клона); возражение 1 критика; истории 1, 2, 3, 18; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

До старта: trail этого Ticket-а получает `.github/workflows/ci.yml` отдельным docs PR-ом с отметкой `owner` (кнопка
«Allow verification change»): workflow CI — путь проверок, без такой записи его Subagent-у править нельзя, и `land` PR
не вольёт.

## Что происходит

- Plugin ставит только приложение: локальный marketplace `harness/.claude-plugin/marketplace.json` (`source "./"`)
  приложение копирует в `~/.claude/worfy-harness/plugin`. ADR-0040
  (`docs/adr/0040-harness-delivery-local-marketplace.md`) отклонил marketplace на GitHub: «нужны сеть и доступ к
  private-репозиторию». Репозиторий публичный с 2026-10-28.
- В корне репозитория manifest-а marketplace нет. Поля `version` в `harness/.claude-plugin/plugin.json` уже нет — так
  и остаётся (возражение 1 критика).
- CI job «Harness без приложения» заводит Ticket 02 той же Wave.

## Что строить

1. **Проверка на чистой папке Claude Code** (`HOME` и `CLAUDE_CONFIG_DIR` во временной папке — правило Ticket-ов, которые
   пишут в `~/.claude`): поддерживает ли Claude Code manifest в корне, который указывает на подпапку `harness/`. Если
   нет — запасной путь из «Рисков» spec-а (`extraKnownMarketplaces` с полем `path` или отдельный репозиторий), и выбор
   записывается в ADR.
2. **Новый ADR** (номер — по правилу ADR Project-а): канал GitHub, marketplace `worfy-harness` из корня публичного
   репозитория, версия — SHA коммита, обновление руками и как включить auto-update, установка из клона — для
   разработки. Он снимает довод ADR-0040; локальный marketplace приложения остаётся как есть.
3. **Manifest marketplace в корне** — `.claude-plugin/marketplace.json`, указывает на `harness/`, без поля `version`.
4. **Шаг CI job-а Ticket-а 02:** установка plugin-а через manifest в корне. Если job Ticket-а 02 ещё не влит, Ticket
   01 добавляет шаг после его merge (rebase на `main`).
5. Удаление plugin-а командой Claude Code не оставляет записей в настройках Claude Code.

## Где в коде

- `.claude-plugin/marketplace.json` — новый manifest в корне
- `harness/.claude-plugin/marketplace.json` — локальный marketplace приложения (не меняется)
- `harness/.claude-plugin/plugin.json` — без `version` (не меняется)
- `docs/adr/0040-harness-delivery-local-marketplace.md` — ссылка на новый ADR
- `.github/workflows/ci.yml` — шаг установки plugin-а через manifest в корне в job-е «Harness без приложения»
- `docs/adr/` — новый ADR о канале GitHub

## Готово, когда

- [ ] В чистой временной папке Claude Code plugin ставится из папки репозитория через manifest в корне, обновляется и
      удаляется командами `claude plugin`; после удаления в настройках Claude Code нет записей `worfy-harness`.
- [ ] Новый ADR влит; ADR-0040 ссылается на него.
- [ ] Шаг установки через manifest в корне есть в CI job «Harness без приложения» и зелёный на Linux, macOS и Windows.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
