# 10 — Flight Recorder живого Run-а пересчитывает по новым строкам, а не всё заново

Type: task
Status: claimed 2026-12-02T08:54Z
Branch: worfy-perf/10
Blocked by: 09
Source: [spec.md](../spec.md), «Ticket-ы», строка 10; «Решения владельца», Q1 («сюда же»: пересчёт Flight Recorder по
новым строкам); «Решения по реализации» («Модули» → main); «Решения по test-ам», «Данные не меняются»; истории 7, 17;
«Волны», Wave 4

Кто: агент.

Глубина ревью: high (main process).

## Что происходит

- Пока открыт живой Run, Flight Recorder каждые 5 s считает timeline заново (`src/main/flight-recorder/service.ts:58`):
  stat всех хвостов в `TailLines.changed()`, `readRunTranscripts` (`src/main/flight-recorder/transcripts.ts:429`) и
  весь `RunView` в renderer.
- Если Wave не называет Session, время prompt-ов ищется по всем transcript-ам целиком (`transcripts.ts:459`).
- После Ticket-а 09 хвосты transcript-ов живого Run-а держит worker индекса transcript-ов.

## Что строить

1. **Пересчёт по новым строкам.** Timeline живого Run-а обновляется только по строкам, дописанным с прошлого
   пересчёта: journal Run-а, его transcript-ы (хвосты из worker-а Ticket-а 09) и log-и gate.
2. **Время prompt-ов** без полного чтения всех transcript-ов: из индекса worker-а или по хвостам.
3. **Renderer получает изменившееся**, а не весь `RunView` каждые 5 s; без изменений — ничего.
4. **Интервал остаётся:** timeline меняется не чаще раза в 5 s, как описывает `docs/features/flight-recorder.md`.
5. **Тот же timeline.** На одной fixture пошаговый пересчёт даёт тот же `RunView`, что полный.
6. **Budget на heavy-user fixture** (Q2): сценарий «Flight Recorder» budget test-а Ticket-а 01, с открытым живым Run-ом
   — p99 блока main thread ≤ 50 ms и ни одного блока дольше 200 ms (в CI — порог из «Итог» Ticket-а 01). Его файл в
   `test/perf/known/` удалён.

## Где в коде

- `src/main/flight-recorder/service.ts` — пересчёт живого Run-а.
- `src/main/flight-recorder/transcripts.ts` — `readRunTranscripts`, время prompt-ов.
- `src/main/ipc/runs.ts` — канал timeline, если он отдаёт изменения.
- `src/renderer/flight-recorder/store.ts` — приём изменений timeline.
- `test/contract/flight-recorder-service.test.ts`, `test/contract/flight-recorder-transcripts.test.ts` — test-ы.
- `test/perf/known/` — удалить файл сценария Flight Recorder.
- `docs/features/flight-recorder.md` — раздел «The live timeline».
- Read only: `src/main/usage/transcript-index/client.ts`, `test/contract/perf/heavy-user.ts`.

## Test-ы

- Contract test: на одной fixture пошаговый пересчёт после 100 дописанных строк даёт тот же `RunView`, что полный
  пересчёт.
- Contract test: пересчёт без новых строк не читает файлов и ничего не шлёт в renderer.
- Contract test: время prompt-ов при Wave без Session не читает transcript-ы целиком.
- Budget test Ticket-а 01: сценарий «Flight Recorder».

## Готово, когда

- [ ] Contract test: пошаговый пересчёт по новым строкам даёт тот же `RunView`, что полный пересчёт, на одной fixture.
- [ ] Contract test: пересчёт без новых строк не читает файлов и ничего не отправляет в renderer.
- [ ] Contract test: время prompt-ов для Wave без Session находится без чтения transcript-ов целиком.
- [ ] Timeline живого Run-а меняется не чаще раза в 5 s, как раньше.
- [ ] Сценарий «Flight Recorder» budget test-а на heavy-user fixture с открытым живым Run-ом: p99 ≤ 50 ms и ни одного
      блока дольше 200 ms; его файл в `test/perf/known/` удалён; числа до и после — в «Итог».
- [ ] (вручную) Сделай: в Stable worfy запусти Autopilot на Wave большого Project-а и держи Flight Recorder этого Run-а
      открытым → Должно быть: timeline растёт по ходу Run-а, worfy не замирает, Canvas двигается без рывков.
  - needs: mac stable
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
