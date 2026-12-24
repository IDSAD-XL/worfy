# 369 — Schedules: run по расписанию получает skills Проекта, в том числе team reviewer

Type: task
Status: claimed 2026-12-24T01:05Z
Branch: worfy-polish/369
Blocked by: None — can start immediately
Source: сообщение владельца со снимком экрана, 2026-12-24 («для schedules нужно дать больше свободы: ежедневное ревью с помощью human-review»)

Кто: агент. Глубина review — `medium`.

## Что происходит

Владелец попросил Assistant каждый день готовить черновики review через `/human-review`. Run по расписанию — Session без человека, а личная папка skills Проекта
(`<Profile folder>/state/human-review/.claude/skills/`) ей не даётся: ADR-0102 исключил все Session без человека, потому что писался про Autopilot, где
черновик никому не нужен. Расписание другое: человек сам назвал skill и принял карточку. Assistant обходит запрет текстом «прочитай skill из папки Profile-а».

## Что делаем

- Run расписания на Claude Code получает личную папку skills Проекта, как Session с человеком. Autopilot и остальные Session без человека — нет.
  Решение владельца 2026-12-24 записано как Amendment к ADR-0102.
- Границы run-а прежние: `git push` и `gh pr create` ждут Allow. Проверить, что запись на GitHub из этого skill (комментарий, review) из run-а без
  человека тоже не уходит сама; если уходит — она ждёт Allow так же.
- Assistant знает, какие skills есть у Проекта для расписания, и пишет в prompt `/human-review`, а не путь к файлу. Имена skills он получает от main.
- Codex: личной папки там нет; карточка с Vendor-ом Codex и таким skill говорит об этом до Accept.
- Проект из нескольких репозиториев: карточка со снимка («Schedules need a git repository») сделана до тикетов 341–343; test держит, что сейчас её нет.

## Готово, когда

- [ ] Test: у run-а расписания папка skills есть, у Autopilot-а нет; сбой чтения Profile не срывает run и назван в его истории.
- [ ] Test: комментарий и review через `gh` из run-а без человека ждут Allow.
- [ ] Test: Assistant получает имена skills Проекта; Codex с таким skill — подсказка до Accept.
- [ ] `docs/features/schedules.md`, `human-review.md` и Amendment к ADR-0102 говорят то же. Mutant-ы красные.
- [ ] CI PR-а зелёный.
- [ ] (вручную) Mac Stable: расписание с `/human-review`, Run now доходит до черновиков, на GitHub ничего не ушло.
  - needs: mac stable

## Где в коде

- `src/main/vendors/claude/options.ts`, `src/main/schedules/run.ts`, `src/main/mcp/app-server.ts`, `src/shared/schedules/acceptance.ts`, `docs/adr/0102-private-project-skills-in-profile-folder.md`
