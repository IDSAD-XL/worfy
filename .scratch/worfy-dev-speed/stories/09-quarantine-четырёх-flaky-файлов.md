# Code story — worfy-dev-speed 09: Quarantine четырёх flaky-файлов и починка до срока

Kind: pr · Epic: worfy-dev-speed · Ticket: 09 · PR: - · Language: ru

## 1. Что было не так

Четыре test-файла чаще других краснили job-ы CI за месяц. По log-ам упавших job-ов flaky оказались четыре e2e test-а
двух из них: два в `test/e2e/autopilot-faults.spec.ts` и два в `test/e2e/evidence-capture.spec.ts`, все на macOS e2e,
от одного до трёх FLAKY с 2026-11-14 у каждого. `harness-scripts-1.test.ts` и `limits-vendors.spec.ts` записей не
получили: первый краснел только от ошибок самих веток, второй с 11-14 не падал ни разу.

- Требование: [Что сделать, п. 1–2](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)

## 2. Запись Quarantine: кто, где, до какого дня

Code: `test/quarantine/evidence-capture-clip-frame-never-comes-back.json:7-12` · key lines: 8, 10, 12

```json
  "platforms": [
    "darwin"
  ],
  "owner": "worfy-dev-speed 09",
  "since": "2026-11-29",
  "until": "2026-12-13"
```

- Что делает: test пропускается только на macOS, владелец записи — этот Ticket, срок — 14 дней с сегодняшнего дня.
  Поле `reason` перед этими строками называет run-ы, job-ы, текст падения и гипотезу.
- Почему здесь: правила записи — шапка `test/quarantine.ts`, Ticket их называет (п. 2); `darwin` — потому что с
  11-14 на Windows ни одного падения этих test-ов.
- Без него: test краснит `ci-ok` на PR-ах, которые его не трогали, если обе попытки падают.
- Требование: [Что сделать, п. 2](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: пока запись действует, test на macOS не идёт вовсе. Настоящая поломка в Evidence-клипах или
  в продолжении Run-а после SIGKILL до `until` на macOS не видна, на Windows test идёт.

## 3. Метка у самого test-а

Code: `test/e2e/autopilot-faults.spec.ts:87-88` · key lines: 87

```ts
quarantined('autopilot-faults-killed-run-goes-on')('the app killed with SIGKILL in the middle of a Wave and started again: the same Run goes on in its own journal, with run-continued after crash and one new Wave command — 01 continued and 02', async () => {
  const world = prepareWorld(scratch)
```

- Что делает: `quarantined('<id>')` из `test/e2e/quarantine.ts` стоит вместо `test`. Помощник находит запись по id и
  пропускает test на платформе записи до `until`. После срока, без записи или на другой платформе test идёт как
  обычно.
- Почему здесь: так требует `test/quarantine.ts` (метка вместо `it`/`test`). `test/unit/quarantine.test.ts` красный,
  если у метки нет записи или у записи нет метки.
- Без него: запись ни на что не влияет, и unit test пределов её не принимает.
- Требование: [Что сделать, п. 2](../issues/09-quarantine-четырёх-flaky-файлов.md#что-сделать)
- Риски и пробелы test-ов: имя test-а в записи должно совпасть с именем в spec-е. Это проверяет unit test, а не
  запуск e2e.

## 4. Что сознательно не меняли

Код, на котором test-ы падают, и сами test-ы не тронуты. Причины по log-ам и направления исправления записаны в «Итог»
Ticket-а; исправления пойдут следующими PR (п. 5 Ticket-а), каждый снимет свою запись. Timeout-ы не поднимались.

## 5. Как проверено

С метками и без записей `pnpm test -- test/unit/quarantine.test.ts` — exit 1, четыре строки «has no entry»; с записями —
exit 0. `pnpm lint`, `pnpm typecheck` — exit 0. Локальный e2e не запускался (запрет владельца): пропуск на macOS
покажет job `macos-e2e` этого PR.

## Проверить себя

1. Почему записи стоят только на `darwin`, хотя тот же test идёт и на Windows?
   - Ответ: с 2026-11-14 все падения этих test-ов были на macOS e2e. На Windows test продолжает идти и сторожит
     поведение.
   - Строки: `test/quarantine/evidence-capture-clip-frame-never-comes-back.json:7-9`
2. Что будет с test-ом 2026-12-14, если исправления к тому дню нет?
   - Ответ: запись истекла, помощник больше не пропускает test, а unit test пределов краснеет и называет запись.
   - Строки: `test/quarantine/evidence-capture-clip-frame-never-comes-back.json:12`
