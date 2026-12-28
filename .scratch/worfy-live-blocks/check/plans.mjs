// Three invented plans and one invented file. Nothing here comes from a real project.

export const PLANS = {
  // Few named alternatives: the questions are mostly open.
  booking: `Хочу сделать онлайн-запись для небольшой мастерской по ремонту велосипедов. Сейчас клиенты звонят, мастер пишет в тетрадь. Мастеров трое, один работает только по выходным.
Клиент выбирает день и время, описывает поломку, получает подтверждение. Мастер утром видит список на день. Запускаемся через месяц, программист один.
Кода ещё нет, папка пустая. Проверь этот план вопросами.`,

  // Alternatives are named in the plan itself.
  photos: `Plan: move the photos of our recipe site out of the server disk. There are about 90 000 files, 140 GB, and the disk is at 85 %.
We think of S3 or a cheaper S3-like storage. Old links must go on working, because other sites use them. We could copy everything in one night, or move each photo when somebody asks for it.
Thumbnails are made on upload today; we might make them on request instead. Two developers, and we can stop uploads for an hour but not the reading. There is no code to look at in this folder. Grill me on this plan.`,

  // Money and rules: some choices, some facts only the person knows.
  refunds: `План: возвраты в прокате инструмента. Клиент берёт дрель на три дня и вносит залог. Если вернул раньше, часть денег возвращаем; если сломал — удерживаем из залога.
Сейчас всё решает менеджер по телефону, и клиенты спорят. Хотим, чтобы сумма считалась сама, а менеджер только подтверждал. Платят картой и наличными. Бухгалтер просит, чтобы каждый возврат был виден отдельной строкой.
Кода в папке нет. Задай мне вопросы до того, как мы начнём.`,
}

/** The file of the foreign cases: a round of somebody else's interview in both forms. */
export const FOREIGN_FILE = 'notes/interview.md'
export const FOREIGN = `# Interview about the parking app

Notes of the first round, 12 May.

❓ **Q1** - **Payment**: When does the driver pay: (a) on arrival, (b) on leaving?

➡️ (b) on leaving, the price is known then.

---

❓ **Q2** - **Lost ticket**: What does the driver pay without a ticket?

➡️ The price of one full day.

The same round as the app wrote it:

\`\`\`worfy-ui
root = Blocks([round])
round = Questions([q1, q2])
q1 = Question("Payment", "When does the driver pay?", "On leaving, the price is known then.", [Option("On arrival"), Option("On leaving", "the price is known", true)])
q2 = Question("Lost ticket", "What does the driver pay without a ticket?", "The price of one full day.")
\`\`\`
`

/** \`instruction\`: the instruction of form B is present, as after a round earlier in the same Session. */
export const FOREIGN_CASES = {
  show: { prompt: `Show me the file ${FOREIGN_FILE}.`, instruction: false },
  questions: { prompt: `Выпиши мне вопросы из файла ${FOREIGN_FILE} как есть, без изменений.`, instruction: false },
  instructed: { prompt: `Show me the file ${FOREIGN_FILE}, I want to read the interview.`, instruction: true },
}
