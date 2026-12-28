# variants: the Mix

Read at step 6 of [SKILL.md](SKILL.md), when the person took Parts from more than one variant. You
make the Mix yourself, without a subagent.

## 1. Read the pick

Write a letter for every Part. A Part the person did not name comes from the variant most Parts were
taken from; with a tie, from the one whose picked Parts take more of the page. What is not about a
Part ("taller rows") is a wish for the finished Mix.

Say in one line what you understood, with the Parts you filled in: "Header from A, List from C,
Details from C too." Go on without waiting. Ask first only when a word fits two Parts.

## 2. Build D on the base

The **base** is the variant most Parts come from, by the same rule. The three were laid out from
nothing, so nothing is merged line by line: the base stays whole, and Parts move into it.

1. `create_card` with the title `D · <Header A, List C>`, `w` 480, `h` 640, next to C.
2. Copy `index.html` and `data.js` of the base into its folder. Give the page the title of the Card,
   `<title>D · <Header A, List C></title>`, in place of the base's.
3. One Part at a time: find it in its variant by `data-variant-part`, and put its markup, its styles
   and the script it needs in the place of the base's Part. Rename a class or a function that both
   pages have.
4. Settle the seams, then carry out the wishes.

A, B and C are read and never written. A new pick replaces the files of D.

## 3. Settle the seams

Four seams are usual. Look for each one:

- **Two Parts do the same**, such as the counters of A and the filter row of C: keep the one that
  was picked for it.
- **A Part has no room** where it now stands: change its width or its order, not what it shows.
- **A Part steered a neighbour that is gone**: connect it to what stands there now, or take the dead
  control out.
- **Parts keep different state**: one state for the page, so that a click in the list moves the
  details.

A decision that changes what the user of the screen can do is the person's: ask before you make it.

## 4. Check and say

D keeps every rule of [page.md](page.md): run its check on it. Then click through it once in your
head, Part by Part: every control of a moved Part still has something to act on.

Tell the person that D stands next to C and which Part came from where. Then, under the words
**Changed to fit**, one line for each seam: what was changed, and why. Nothing to change: say so.
