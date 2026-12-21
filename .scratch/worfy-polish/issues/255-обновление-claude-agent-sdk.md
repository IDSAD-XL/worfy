# 255 — Обновление `@anthropic-ai/claude-agent-sdk` с 0.3.332 до текущей версии

Type: task
Status: done 2026-12-21T23:16Z
PR: #3208
Branch: worfy-polish/255
Blocked by: —
Source: решение владельца 2026-12-21 (закрыт dependabot PR #2505: 0.3.332 → 0.3.352, три CI job-а красные).

Кто: агент. Глубина review — `medium`. Начинать после ticket-а 03 Epic-а worfy-habits (Habit-ы через hook
`UserPromptSubmit` в опциях SDK), чтобы не менять SDK под работающим ticket-ом.

## Что происходит

- `package.json` держит `@anthropic-ai/claude-agent-sdk` на `0.3.332`.
- Dependabot PR #2505 поднимал его до `0.3.352`; на нём красными были три CI job-а. PR закрыт владельцем 2026-12-21:
  обновление идёт этим ticket-ом, с починкой.

## Что делаем

- Поднять SDK до последней версии на момент работы, прочитать её release notes от 0.3.332 и перечислить в PR
  изменения, которые касаются worfy (опции `query`, hook-и, сообщения transcript-а, permission-ы).
- Починить то, что сломалось, не ослабляя test-ы.

## Готово, когда

- [ ] `package.json` и lockfile на новой версии; gate fast зелёный.
  - evidence: gate pass · `gate fast` exit 0 · mac - · e5f82a96ebb3f0ba010b50887b79df5f00cf281e
- [ ] CI PR-а зелёный на всех платформах.
  - evidence: ci-check pass · CI run 50898482567 on PR #3208: ci-ok pass (linux, windows, macos-e2e 1-3 after one rerun of a hung shard) · linux - · cb7b6af07f37a863fbd9c246e5410260dcd951d8
- [ ] В описании PR — список изменений SDK, которые касаются worfy, и что с каждым сделано.
  - evidence: review pass · PR #3208 body: SDK changes 0.3.333..0.3.354 that touch worfy; VERIFIED medium review · - - · cb7b6af07f37a863fbd9c246e5410260dcd951d8

## Тесты

- Существующие contract test-ы Claude driver-а (`test/contract/`) — без изменений ожиданий, кроме тех, что меняет
  сам SDK (каждое такое изменение названо в PR).

## Где в коде

- `package.json`, `pnpm-lock.yaml` — версия SDK.
- `src/main/vendors/claude/` — driver, который строит опции SDK.
