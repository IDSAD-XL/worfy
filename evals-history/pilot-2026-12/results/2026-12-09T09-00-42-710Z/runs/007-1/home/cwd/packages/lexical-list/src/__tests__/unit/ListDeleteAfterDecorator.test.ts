/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import {$createHeadingNode, $createQuoteNode} from '@lexical/rich-text';
import {
  $createTextNode,
  $getRoot,
  $getSelection,
  $isParagraphNode,
  $isRangeSelection,
} from 'lexical';
import {
  $createTestDecoratorNode,
  initializeUnitTest,
} from 'lexical/src/__tests__/utils';
import {assert, describe, expect, test} from 'vitest';

import {$createListItemNode, $createListNode, $isListNode} from '../..';

describe('Backspace at the start of a list after a block decorator', () => {
  initializeUnitTest(testEnv => {
    for (const text of ['', 'abc']) {
      test(`keeps the decorator and unwraps the list item (text: "${text}")`, async () => {
        const {editor} = testEnv;
        await editor.update(
          () => {
            const decorator = $createTestDecoratorNode().setIsInline(false);
            const listItem = $createListItemNode();
            if (text) {
              listItem.append($createTextNode(text));
            }
            const second = $createListItemNode().append(
              $createTextNode('second'),
            );
            $getRoot()
              .clear()
              .append(
                decorator,
                $createListNode('bullet').append(listItem, second),
              );
            listItem.selectStart();
          },
          {discrete: true},
        );

        await editor.update(
          () => {
            const selection = $getSelection();
            assert($isRangeSelection(selection));
            selection.deleteCharacter(true);
          },
          {discrete: true},
        );

        editor.read(() => {
          const children = $getRoot().getChildren();
          expect(children.map(n => n.getType())).toEqual([
            'test_decorator',
            'paragraph',
            'list',
          ]);
          const paragraph = children[1];
          assert($isParagraphNode(paragraph));
          expect(paragraph.getTextContent()).toBe(text);
          const list = children[2];
          assert($isListNode(list));
          expect(list.getTextContent()).toBe('second');
          const selection = $getSelection();
          assert($isRangeSelection(selection));
          expect(selection.isCollapsed()).toBe(true);
          expect(selection.anchor.getNode().getTopLevelElement()).toBe(
            paragraph,
          );
          expect(selection.anchor.offset).toBe(0);
        });
      });
    }

    test('a nested first item keeps its text', async () => {
      const {editor} = testEnv;
      await editor.update(
        () => {
          const decorator = $createTestDecoratorNode().setIsInline(false);
          const inner = $createListItemNode().append($createTextNode('a'));
          $getRoot()
            .clear()
            .append(
              decorator,
              $createListNode('bullet').append(
                $createListItemNode().append(
                  $createListNode('bullet').append(inner),
                ),
                $createListItemNode().append($createTextNode('b')),
              ),
            );
          inner.selectStart();
        },
        {discrete: true},
      );
      await editor.update(
        () => {
          const selection = $getSelection();
          assert($isRangeSelection(selection));
          selection.deleteCharacter(true);
        },
        {discrete: true},
      );
      editor.read(() => {
        expect($getRoot().getTextContent()).toContain('a');
        expect($getRoot().getTextContent()).toContain('b');
      });
    });

    test('a non-empty heading inside a quote is not a no-op', async () => {
      const {editor} = testEnv;
      await editor.update(
        () => {
          const decorator = $createTestDecoratorNode().setIsInline(false);
          const heading = $createHeadingNode('h1').append($createTextNode('a'));
          $getRoot()
            .clear()
            .append(decorator, $createQuoteNode().append(heading));
          heading.selectStart();
        },
        {discrete: true},
      );
      await editor.update(
        () => {
          const selection = $getSelection();
          assert($isRangeSelection(selection));
          selection.deleteCharacter(true);
        },
        {discrete: true},
      );
      editor.read(() => {
        // Unchanged pre-existing behavior: the decorator is deleted
        expect(
          $getRoot()
            .getChildren()
            .map(n => n.getType()),
        ).toEqual(['quote']);
        expect($getRoot().getTextContent()).toBe('a');
      });
    });

    test('a single-item list becomes a paragraph', async () => {
      const {editor} = testEnv;
      await editor.update(
        () => {
          const decorator = $createTestDecoratorNode().setIsInline(false);
          const listItem = $createListItemNode();
          $getRoot()
            .clear()
            .append(decorator, $createListNode('number').append(listItem));
          listItem.selectStart();
        },
        {discrete: true},
      );
      await editor.update(
        () => {
          const selection = $getSelection();
          assert($isRangeSelection(selection));
          selection.deleteCharacter(true);
        },
        {discrete: true},
      );
      editor.read(() => {
        expect(
          $getRoot()
            .getChildren()
            .map(n => n.getType()),
        ).toEqual(['test_decorator', 'paragraph']);
      });
    });
  });
});
