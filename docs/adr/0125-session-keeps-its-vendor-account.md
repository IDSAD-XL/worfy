# 0125 — Аккаунт на Project, записан у Session, сверка перед `resume`
Дата: 2026-12-09. Статус: принят. Дополняет [ADR-0095](0095-orchestrator-node-keeps-its-vendor.md).

Ticket [`worfy-accounts/06`](../../.scratch/worfy-accounts/issues/06-аккаунт-session-сверка-перед-resume.md); spec
Epic-а [`worfy-accounts`](../../.scratch/worfy-accounts/spec.md): решения владельца 6 и 7, решение советника 11,
«Решения по реализации» («Модель и хранение», «Запуск и сверка»), Seam 1 в «Решениях по test-ам».

**Контекст.** У Vendor-а на Machine может быть несколько Vendor account (модель и список — Ticket 03,
`src/shared/vendors/account.ts`, `src/main/vendors/accounts-store.ts`). У Project-а — один аккаунт на Vendor-а
(Ticket 05, поле `vendorAccounts` настроек Project-а). Владелец хочет только разделения (решение 1): разговор, начатый
под одним аккаунтом (одной организацией), никогда не продолжается под другим. ADR-0095 уже решил то же для Vendor-а:
Node Orchestrator-а помнит Vendor своей Session, и при другом Vendor-е Project-а сохранённая Session не
возобновляется. Аккаунт меняется так же редко и с той же ценой ошибки, но ошибка тише: `resume` под другим аккаунтом
Vendor может принять, и prompt-ы уйдут не в ту организацию.

**Решение.**
1. **Аккаунт на Project, у Session своего выбора нет.** Новая Session любого вида — Session Node, Orchestrator,
   Autopilot, scheduled run, Fork from here — идёт под аккаунтом, который Project называет для её Vendor-а сейчас.
2. **Session записывает аккаунт рядом с Vendor-ом**: id аккаунта и отпечаток входа (`sha256:` от Vendor-а, email и
   организации, `signInFingerprint`, `src/main/vendors/account.ts`; email в записи не читается). Отпечатка нет, пока у
   аккаунта нет подтверждённого входа. Места записи: `data` Session Node-а и Node-а Orchestrator-а, запись в
   `live-sessions.json`, события `run-started` и `wave-started` journal Autopilot, строка scheduled run. Session,
   найденная в папке аккаунта (терминал, Claude desktop), получает аккаунт этой папки (список папок — ADR-0124).
   Запись без аккаунта — сделанная до этого ADR — значит первый аккаунт Vendor-а.
3. **Аккаунт берётся из записи Session**, а не перечитывается из настроек Project-а: он в `SessionLaunch.account`, и
   каждый процесс Session — после сбоя, Restart, перехода между attended и unattended — получает его в
   `SessionStart.account`. Env процесса из аккаунта строит Ticket 08 (папка аккаунта в `CLAUDE_CONFIG_DIR` или
   `CODEX_HOME`).
4. **Сверка перед каждым `resume`** (`sameSessionAccount`, правило Resume `src/main/agent/resume.ts`): id аккаунта
   записи равен id аккаунта Project-а, и отпечатки равны, когда известны оба. Новый вход в папке аккаунта («Use this
   sign-in», новый отпечаток) делает старые Session-ы этого аккаунта только читаемыми. Не совпало:
   - Session Node — Resume, Start и Continue отказаны с «Started under another account» до старта процесса; Node и
     transcript остаются, новый разговор — New session;
   - Orchestrator и Autopilot — новая Session, как при смене Vendor-а (ADR-0095): Node держит прежние `sessionId`,
     аккаунт и стоимость до первого `init` новой Session;
   - scheduled run, оборванный перезапуском, не продолжается: исход Interrupted (ADR-0108, Amendment 2026-12-05);
   - Fork from here между аккаунтами отказан («A Session of another account cannot be forked»).
   Разговоры между аккаунтами не копируются.

**Что не меняется.** Правило ADR-0010 и ADR-0095: в `data` Node-а — только ключи к Session, не её состояние. Аккаунт и
отпечаток — такие же ключи, как `vendor`. Согласие Schedule-а (ADR-0118, пункт 3) не трогается: снимает ли его смена
аккаунта — открытый вопрос владельцу (Ticket 05).

**Последствия.**
- Схемы `data` Node-ов (`src/shared/ipc/sessions.ts`, `src/shared/ipc/orchestrator.ts`), `live-sessions.json`,
  journal и строки scheduled run получают необязательные `account` и `signInFingerprint`; старые файлы читаются как
  первый аккаунт. Отказ Resume получил причину `account`.
- Старая сборка полей не знает: после отката она возобновит Session, не сверяя аккаунт. Пока Session-ы не идут в
  папке аккаунта (до Ticket-а 08), это ничего не стоит; после — откат на сборку до этого ADR снимает защиту.
- Без второго аккаунта ничего не меняется: все записи — первый аккаунт, сверка проходит.

## Considered Options

- **Аккаунт в записи Session, сверка перед `resume`** (выбрано): то же правило, что у Vendor-а в ADR-0095, и одна
  функция сверки для всех видов Session.
- **Перечитывать аккаунт Project-а при каждом старте процесса**: проще, но смена аккаунта Project-а продолжила бы
  старые разговоры под новым аккаунтом — ровно то, чего владелец не хочет (решение 7).
- **Полагаться на проверку Vendor-а**: Codex 0.168 сверяет аккаунт при продолжении thread-а только для своих
  терминальных клиентов и выключен по умолчанию (заметка Ticket-а 03); что делает Claude Code в режиме SDK, по коду не
  узнать. worfy защищён только своей сверкой.
- **Копировать разговор в новый аккаунт**: исключено решением владельца 7.
