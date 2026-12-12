# 09 — Transcript-ы, Limits, limits ledger, Eco, Harness plugin и Health check по аккаунтам

Type: grilling
Status: done 2026-12-08T15:26Z
Blocked by: 02
Source: [map.md](../map.md), [бриф Orchestrator-а](../brief.md)

## Question

- Что читает папку Claude Code (поиск по Session-ам, Code stories, Flight Recorder, Limits): все аккаунты сразу или
  аккаунт Project-а.
- Harness plugin: ставится в каждую папку аккаунта или подключается к Session-ам иначе.
- Health check: строка входа на каждый аккаунт; что из этого critical.
- Eco mode и limits ledger: считаются по аккаунту.

## Answer

Владелец 2026-12-08, второй раунд Q10–Q12: «7-12 да». Факты — [заметка Ticket-а 02](../research-где-worfy-считает-папку-claude-одной.md).

- Q10. Limits, limits ledger, ожидания и бюджет Autopilot, пороги Schedules и Plan preset считаются по Vendor
  account; проверки Project-а смотрят окна его аккаунта; со вторым аккаунтом Limits показываются строкой на аккаунт.
  Eco mode остаётся настройкой Project-а.
- Q11. Health check: строка входа на каждый Vendor account; critical — если аккаунтом пользуется открытый Project,
  иначе non-critical; Fix открывает Terminal входа этого аккаунта.
- Q12. Баг, который есть уже сейчас (`CLAUDE_CONFIG_DIR` в профиле shell: Session-ы пишут в ту папку, worfy читает
  `~/.claude`), уходит Orchestrator-у отдельным Ticket-ом:
  [для Orchestrator-а](../для-orchestrator-а-claude-config-dir.md).

Решения советника без владельца (войдут в черновик отдельным разделом):

- Читатели папки Claude Code (Canvas, поиск, Subagent-ы, правило Resume, Orchestrator, continuity, Flight Recorder,
  Work track, usage index, Masking) читают все папки, известные Machine: `~/.claude`, папку из env агента и папку
  каждого Vendor account. Per-Project вид фильтрует по Project-у, как сейчас.
- Процессы вне Session, которые несут текст Project-а (narrator Product Session, Terminal AI, Code story, черновик
  Profile, MCP inventory, проверка connector-ов), идут через Vendor account Project-а; запасной процесс Terminal AI —
  свой на аккаунт.
- Harness: Session-ам Claude ничего не нужно — Harness приходит из самого worfy. Для `claude`, запущенного человеком
  в Terminal-е Project-а, Harness ставится и обновляется в папке каждого Vendor account так же, как в `~/.claude`.
  Codex: Harness ставится в каждую `CODEX_HOME`; его hooks одобряются в каждой папке.
- Guard Harness (области, куда агентам нельзя писать) закрывает папки Vendor account так же, как `~/.claude` и
  `~/.codex`, с теми же открытыми местами memory и plans.

Assistant (один на Machine, над всеми Project-ами) перенесён в Ticket 06: чьим аккаунтом он ходит, зависит от аккаунта
по умолчанию.
