# 454 — Demo project создаётся и удаляется после обрыва

Type: task
Status: claimed 2026-12-25T05:22Z
Branch: worfy-polish/454
Blocked by: —
Source: глубокий review «Projects и старт», 2026-12-25 (Opus и Fable; Demo нашли обе модели); показано чтением кода на ee1f15a52, test-ов ещё нет. Stop черновика Profile из того же отчёта отдан ticket-у 435, он держит `connect.ts`

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Создание demo оборвано (выход, crash) после записи Profile: запись `demo` пишется последней (`src/main/getting-started/demo.ts:321`, `:337`, `:343`, `:346`). Дальше «Create demo project» каждый раз берёт новую папку и отвечает «a Profile named worfy-demo that this demo did not create» (`:324-328`), хотя создал его он сам. До `project-connect` worfy пишет в состояние «создаётся» с папкой. Следующий вызов, если `profileIsOurs` подтверждает эту папку, снимает Profile, строку списка и папку и создаёт demo заново. Чужой Profile и чужая папка не трогаются никогда: удаляется только то, что подтверждено и записью, и Profile-ом. Файлы, которые человек положил в папку demo сам, не удаляются молча: правило то же, что у «Remove the demo project».
2. Удаление demo оборвано между снятием Profile (`src/main/getting-started/remove.ts:238`) и записью (`:252`): «Create demo project» отвечает ok и открывает Project без Profile (`demo.ts:195-204`, `:354`), «Remove the demo project» отказывает всегда (`remove.ts:135`, `:220-221`). Удаление, у которого Profile уже нет, а папка из записи есть, идёт дальше без шага Profile; `reopen` проверяет Profile.
3. Скрипт записи Profile для demo не знает о выходе worfy (`src/main/ipc/getting-started.ts:149`; у Add project `signal` есть, `src/main/ipc/projects.ts:123-129`). Сделай так же.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления: для 1 и 2 с временным Harness home и настоящим `project-connect`, обрыв до и после каждого шага; для 1 ещё чужой Profile с тем же именем и файл человека в папке.
- [ ] Прежние test-ы Getting started зелёные, mutant-ы красные. `docs/features/onboarding.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/getting-started/demo.ts`, `src/main/getting-started/remove.ts`, `src/main/getting-started/state.ts`, `src/main/ipc/getting-started.ts`
