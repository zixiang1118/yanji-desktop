import test from 'node:test';
import assert from 'node:assert/strict';
import { renderChatMarkdown, hasInteractiveCode } from '../public/chat-markdown.js';

test('completed HTML and SVG code blocks expose inline previews with escaped, collapsed source', () => {
  const html = renderChatMarkdown('```html\n<script>parent.bad = true</script>\n```');
  assert.match(html, /data-preview-language="html"/);
  assert.match(html, /暂停预览/);
  assert.match(html, /下载 HTML/);
  assert.match(html, /<details class="chat-code-preview-source"><summary>查看源码<\/summary>/);
  assert.match(html, /&lt;script&gt;parent.bad = true&lt;\/script&gt;/);
  assert.doesNotMatch(html, /<script>|<iframe/);
  assert.match(renderChatMarkdown('```svg\n<svg/>\n```'), /下载 SVG/);
  assert.doesNotMatch(renderChatMarkdown('```html\n<p>unfinished'), /chat-code-preview/);
  assert.doesNotMatch(renderChatMarkdown('```html\n<p>done</p>\n```', [], 0, {previews: false}), /chat-code-preview/);
});

test('interactive markup bypasses static SVG handling only when a complete block is present', () => {
  assert.equal(hasInteractiveCode('```html\n<svg></svg>\n```'), true);
  assert.equal(hasInteractiveCode('```svg\n<svg><animate attributeName="x"/></svg>\n```'), true);
  assert.equal(hasInteractiveCode('```svg\n<svg><rect/></svg>\n```'), false);
  assert.equal(hasInteractiveCode('```html\n<svg></svg>'), false);
  assert.equal(hasInteractiveCode('```xml\n<svg><animateMotion dur="1s"/></svg>\n```'), true);
});

test('a completed standalone HTML document also previews inline among Markdown paragraphs', () => {
  const document = '<!DOCTYPE html>\n<html><body><svg></svg></body></html>';
  const reply = '动画如下。\n' + document + '\n\n以上为预览。';
  assert.equal(hasInteractiveCode(reply), true);
  assert.match(renderChatMarkdown(reply), /<p>动画如下。<\/p><section class="chat-code-preview"/);
  assert.match(renderChatMarkdown(reply), /&lt;!DOCTYPE html&gt;[\s\S]*<p>以上为预览。<\/p>/);
  assert.doesNotMatch(renderChatMarkdown(document, [], 0, {previews:false}), /chat-code-preview/);
  assert.equal(hasInteractiveCode('<!DOCTYPE html>\n<html><body><p>未完成'), false);
  assert.equal(hasInteractiveCode('```text\n' + document + '\n```'), false);
});
