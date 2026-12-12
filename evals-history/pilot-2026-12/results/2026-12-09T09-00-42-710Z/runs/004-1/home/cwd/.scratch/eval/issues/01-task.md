# 01: The task

Type: task
Status: open

## What to do

Bug: List: delete the leading ListItemNode will also delete the previous DecoratorBlockNode
Lexical version: 0.12.2

## Steps To Reproduce

1. Open the playground at https://playground.lexical.dev/
2. Append a `DecoratorBlockNode` to the document, for example, a `TweetNode`
3. Insert a list after the `DecoratorBlockNode`
4. Delete the first list item, and the previous `DecoratorBlockNode` will also be removed

https://github.com/facebook/lexical/assets/6022672/2ccbc2a0-af27-4d3f-a244-804f43249fec

## The current behavior

Both the `ListNode` and the previous `DecoratorBlockNode` are deleted.

## The expected behavior

Only `ListNode` would be deleted. (I will be more than happy to see the `ListNode` be replaced by a `ParagraphNode` if possible! That's the default behavior in other editors.)

## Interface

No new interfaces are introduced.

## Where in the code

- Not named: find the files in this repository.

## Done when

- [ ] What the section above asks is done.
- [ ] `npx vitest run --project unit packages/lexical-list` exits 0.
