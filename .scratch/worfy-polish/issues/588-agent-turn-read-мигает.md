# 588: Test «pushes the turn again as its files grow» не мигает

Type: task
Status: open
Blocked by: None — can start immediately
Source: остатки review batch-ей 62 и 63, 2026-12-28 (номера строк — по голове batch-а 63, перечитать перед правкой)

Кто: агент. Глубина review — `low`.

## Что случилось

`test/contract/agent-turn-read.test.ts:380` изредка красный и на main: он ждёт времени, а не состояния.

`test/contract/terminal-snippet.test.ts:547` краснеет, когда рядом идут другие test-ы: `LEFT` кончается через `sleep 0.5`, и второй процесс не успевает напечатать свой pid.

## Что получает человек

CI не краснеет без причины.

## Что делаем

1. Найти причину по журналу CI, а не догадкой; если мигает сам код — исправить код.
2. Test ждёт состояния; часы — подставные. `LEFT` ждёт, пока оба процесса назвали себя.

## Готово, когда

- [ ] `--repeats 9` под нагрузкой (три vitest-а рядом) — exit 0.
- [ ] CI PR-а зелёный.
