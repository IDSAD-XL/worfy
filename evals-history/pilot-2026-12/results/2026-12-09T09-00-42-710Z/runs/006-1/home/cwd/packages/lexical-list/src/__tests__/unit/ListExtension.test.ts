/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */
import {buildEditorFromExtensions, defineExtension} from '@lexical/extension';
import {
  $createListItemNode,
  $createListNode,
  $isListItemNode,
  $isListNode,
  CheckListExtension,
  ListExtension,
  type ListItemNode,
} from '@lexical/list';
import {RichTextExtension} from '@lexical/rich-text';
import {
  $createTextNode,
  $getRoot,
  $getSelection,
  $isParagraphNode,
  $isRangeSelection,
  DELETE_CHARACTER_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
} from 'lexical';
import {
  $createTestDecoratorNode,
  invariant,
  TestDecoratorNode,
} from 'lexical/src/__tests__/utils';
import {describe, expect, it} from 'vitest';

// TODO: write more tests here
describe('ListExtension', () => {
  const extension = defineExtension({
    $initialEditorState: () => {
      $getRoot().append(
        $createListNode('number').append(
          $createListItemNode().append($createTextNode('item 1')),
          $createListItemNode().append($createTextNode('item 2')),
        ),
      );
    },
    dependencies: [ListExtension, RichTextExtension],
    name: '[root]',
  });
  it('Creates the list', () => {
    using editor = buildEditorFromExtensions(extension);
    editor.update(
      () => {
        const ol = $getRoot().getFirstChildOrThrow();
        expect($isListNode(ol)).toBe(true);
      },
      {discrete: true},
    );
  });
});
describe('CheckListExtension', () => {
  const extension = defineExtension({
    $initialEditorState: () => {
      $getRoot().append(
        $createListNode('check').append(
          $createListItemNode(true).append($createTextNode('checked')),
          $createListItemNode(false).append($createTextNode('unchecked')),
        ),
      );
    },
    dependencies: [CheckListExtension, RichTextExtension],
    name: '[root]',
  });

  it('Preserves numbering when configured via extension', () => {
    const ConfiguredListExtension = {
      ...ListExtension,
      config: {
        hasStrictIndent: false,
        shouldPreserveNumbering: true, // The override
      },
    };

    const configuredExtension = defineExtension({
      $initialEditorState: () => {
        const list = $createListNode('number');
        const item1 = $createListItemNode().append($createTextNode('A'));
        const emptyItem = $createListItemNode();
        const item2 = $createListItemNode().append($createTextNode('B'));
        list.append(item1, emptyItem, item2);
        $getRoot().append(list);
      },
      dependencies: [ConfiguredListExtension, RichTextExtension],
      name: '[root-configured]',
    });

    using editor = buildEditorFromExtensions(configuredExtension);

    editor.update(() => {
      const root = $getRoot();
      const list = root.getFirstChildOrThrow();
      if ($isListNode(list)) {
        const emptyItem = list.getChildAtIndex(1);

        invariant(
          $isListItemNode(emptyItem),
          'Expected second child to be a list item',
        );

        emptyItem.select();
      }
    });

    editor.dispatchCommand(INSERT_PARAGRAPH_COMMAND, undefined);

    editor.update(() => {
      const root = $getRoot();
      const children = root.getChildren();

      // We expect 3 children now: List, Paragraph, List
      expect(children).toHaveLength(3);

      const secondList = children[2];
      invariant($isListNode(secondList), 'Expected third child to be a list');

      // Since we split at Item 1 (index 0), the next list should start at 2
      // Item 1 stays in List 1. Item 2 moves to List 2.
      expect(secondList.getStart()).toBe(2);
    });
  });

  it('Creates the list', () => {
    using editor = buildEditorFromExtensions(extension);
    editor.update(
      () => {
        const ul = $getRoot().getFirstChildOrThrow();
        expect($isListNode(ul)).toBe(true);
      },
      {discrete: true},
    );
  });
});

describe('Backspace at the start of a list after a block decorator', () => {
  function buildEditor(itemCount: number) {
    return buildEditorFromExtensions(
      defineExtension({
        $initialEditorState: () => {
          const list = $createListNode('bullet');
          for (let i = 0; i < itemCount; i++) {
            list.append(
              $createListItemNode().append($createTextNode(`item ${i}`)),
            );
          }
          $getRoot().append(
            $createTestDecoratorNode().setIsInline(false),
            list,
          );
          list.getFirstChildOrThrow<ListItemNode>().selectStart();
        },
        dependencies: [ListExtension, RichTextExtension],
        name: '[root]',
        nodes: [TestDecoratorNode],
      }),
    );
  }

  it.each([1, 2])(
    'converts the first list item to a paragraph and keeps the decorator (%i items)',
    itemCount => {
      using editor = buildEditor(itemCount);
      editor.update(
        () => {
          editor.dispatchCommand(DELETE_CHARACTER_COMMAND, true);
        },
        {discrete: true},
      );
      editor.read(() => {
        const [decorator, paragraph, ...rest] = $getRoot().getChildren();
        expect(decorator).toBeInstanceOf(TestDecoratorNode);
        invariant($isParagraphNode(paragraph), 'expecting a paragraph');
        expect(paragraph.getTextContent()).toBe('item 0');
        if (itemCount === 1) {
          expect(rest).toHaveLength(0);
        } else {
          expect(rest).toHaveLength(1);
          expect($isListNode(rest[0])).toBe(true);
          expect(rest[0].getTextContent()).toBe('item 1');
        }
        const selection = $getSelection();
        invariant($isRangeSelection(selection), 'expecting RangeSelection');
        expect(selection.isCollapsed()).toBe(true);
        expect(selection.anchor.offset).toBe(0);
        expect(paragraph.isParentOf(selection.anchor.getNode())).toBe(true);
      });
    },
  );
});
