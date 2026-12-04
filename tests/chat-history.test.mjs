import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createChatHistory } = require('../chat-history');

const MINUTE = 60 * 1000;
const reply = (text) => `{"text":"${text}","emotion":"happy","motion":"idle"}`;

test('chat turns are kept in order and only role/content go into a request', () => {
  let now = 1_000_000;
  const history = createChatHistory({ now: () => now });
  history.push('今晚放烟花吗？', reply('放呀！'));
  now += MINUTE;
  history.push('几点开始？', reply('天黑就开始！'));
  assert.deepEqual(history.forRequest(), [
    { role: 'user', content: '今晚放烟花吗？' },
    { role: 'assistant', content: reply('放呀！') },
    { role: 'user', content: '几点开始？' },
    { role: 'assistant', content: reply('天黑就开始！') },
  ]);
});

test('turns older than 30 minutes are left out of requests and dropped on the next push', () => {
  let now = 1_000_000;
  const history = createChatHistory({ now: () => now });
  history.push('早上好', reply('早呀！'));
  now += 31 * MINUTE;
  assert.deepEqual(
    history.forRequest(),
    [],
    'a morning chat is not "what we just talked about" at night'
  );
  history.push('晚安', reply('晚安～'));
  assert.deepEqual(history.forRequest(), [
    { role: 'user', content: '晚安' },
    { role: 'assistant', content: reply('晚安～') },
  ]);
  assert.equal(history.size(), 2, 'the stale turn is pruned');
});

test('clear forgets the conversation', () => {
  const history = createChatHistory();
  history.push('你好', reply('你好呀！'));
  history.clear();
  assert.deepEqual(history.forRequest(), []);
  assert.equal(history.size(), 0);
});

test('history keeps at most ten complete turns, including in memory', () => {
  const history = createChatHistory();
  for (let i = 0; i < 100; i++) history.push(`user-${i}`, reply(`reply-${i}`));
  assert.equal(history.size(), 20);
  assert.equal(history.forRequest()[0].content, 'user-90');
  assert.equal(history.forRequest().at(-1).content, reply('reply-99'));
});

test('reading expired history releases it without requiring another sent message', () => {
  let now = 0;
  const history = createChatHistory({ now: () => now });
  history.push('你好', reply('你好'));
  now = 31 * MINUTE;
  assert.deepEqual(history.forRequest(), []);
  assert.equal(history.size(), 0);
});
