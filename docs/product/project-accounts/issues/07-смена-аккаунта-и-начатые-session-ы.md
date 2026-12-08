# 07 — Смена аккаунта Project-а и уже начатые Session-ы

Type: grilling
Status: done 2026-12-08T16:10Z
Blocked by: 01, 02
Source: [map.md](../map.md), [бриф Orchestrator-а](../brief.md)

## Question

- Человек меняет аккаунт Project-а: что с начатыми Session-ами — не продолжаются, продолжаются копией в новом
  аккаунте, или остаются в старом аккаунте до конца.
- Autopilot (worfy сам ведёт Ticket-ы Epic-а без человека): Session начата под другим аккаунтом — Ticket
  останавливается с причиной, Session не продолжается.
- `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG`: ставить ли его Session-ам worfy, если worfy сам сверяет аккаунт до
  `resume`.
- Session, начатая вне worfy (терминал, Claude desktop) под другим аккаунтом и показанная на Canvas.

## Comments

- 2026-12-08, второй раунд, Q7–Q9 — владелец: «7-12 да».
  - Q7. Vendor account записывается у Session рядом с её Vendor-ом: data Node-а, Orchestrator, список живых Session-ов
    Project-а, journal Autopilot, запись scheduled run. Перед каждым `resume` worfy сверяет; не совпало — Session не
    продолжается никогда. Образец — ADR-0095 для Vendor-а.
  - Q8. Смена аккаунта Project-а — с подтверждением; идущие Session-ы Project-а останавливаются. Старые Session-ы
    читаются, вместо Continue — New session в новом аккаунте, пустая. Orchestrator и Autopilot сами начинают новую
    Session, как при смене Vendor-а. Разговоры в новый аккаунт не копируются, Fork from here между аккаунтами нет.
    Так же — Session-ы, начатые вне worfy (терминал, Claude desktop) под другим аккаунтом.
  - Q9. worfy запоминает login и организацию аккаунта при добавлении и сверяет их при старте каждого процесса. Не
    совпало — под этим аккаунтом ничего не уходит, даже первое сообщение; Autopilot и Schedules останавливаются с
    причиной; в Needs you — «Claude account "Work" is signed in as another account». Дальше — только после нового
    входа или подтверждения человека. Можно ли проверить до первого сообщения — покажет spike.
- Открыто: нужен ли worfy `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` — ждёт Ticket 01 (что делает `resume` под чужим
  аккаунтом в Agent SDK).

## Answer

Q7–Q9 — в Comments выше («7-12 да»). Q18 — владелец 2026-12-08: «18 да». worfy не ставит своим Session-ам
`CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG`: сверка worfy идёт раньше, диалог Claude Code остаётся второй защитой. Если spike
покажет, что в Agent SDK диалог вешает Session, worfy поступает как в Q9: останавливает Session и пишет в Needs you.
