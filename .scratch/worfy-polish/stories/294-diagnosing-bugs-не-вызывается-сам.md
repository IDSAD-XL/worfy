# Code story — worfy-polish 294: фраза case-а trigger-diagnosing-bugs-1 больше не называет причину

Kind: pr · Epic: worfy-polish · Ticket: 294 · PR: - · Language: ru

## 1. Фраза, которой нужен skill

Code: `harness/evals/trigger-diagnosing-bugs-1/prompt.md:9-10` · key lines: 10

```md
---
The test of sum() passes on my machine and fails on the CI runner about once in ten runs. Diagnose this.
```

- Что делает: просит разобрать test, который краснеет изредка и только в CI.
- Почему здесь: прежняя фраза содержала ответ («23» вместо 5 для чисел из командной строки), и agent верно отвечал после короткого чтения кода, не вызывая skill.
- Без него: case красный на main (0.63–0.67 при пороге 0.8), хотя skill и его описание исправны.
- Требование: [Готово, когда](../issues/294-diagnosing-bugs-не-вызывается-сам.md#готово-когда)
- Риски и пробелы test-ов: один run из шести skill не вызвал; порог 0.8 при трёх run-ах допускает один промах.
