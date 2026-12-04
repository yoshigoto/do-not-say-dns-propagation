import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { ADDRESSES, TTL, advance, change, clearBrowser, clearHttp, clientAction, createComparison, createSimulation, describeResult, remaining, request, sharedAction } from '../public/simulation.js';

test('wording describes the observed source rather than attributing every result to DNS', () => {
  const state = createSimulation();
  request(state);
  assert.equal(describeResult(state).wording, null);
  change(state);
  request(state);
  assert.match(describeResult(state).wording, /HTTP キャッシュ/);
  clearHttp(state);
  request(state);
  assert.match(describeResult(state).wording, /ブラウザーの DNS キャッシュ.*変更前/);
  clearBrowser(state);
  request(state);
  assert.match(describeResult(state).wording, /フルサービスリゾルバー.*変更前/);
  advance(state, 120);
  clearBrowser(state);
  request(state);
  assert.match(describeResult(state).wording, /権威サーバーから新しい/);
});

test('wording distinguishes a cached NXDOMAIN from an authoritative response', () => {
  const state = createSimulation('negative');
  request(state);
  change(state);
  assert.match(describeResult(state).wording, /権威サーバー/);
  request(state);
  assert.match(describeResult(state).wording, /以前の応答.*キャッシュ/);
  advance(state, 120);
  assert.match(describeResult(state).wording, /以前の応答.*キャッシュ/);
});

test('two users share changes and time but independently cache address and delegation answers', () => {
  for (const scenario of ['address', 'delegation']) {
    const comparison = createComparison(scenario);
    const [a, b] = comparison.clients;
    clientAction(comparison, 0, request);
    sharedAction(comparison, change);
    sharedAction(comparison, change);
    assert.equal(comparison.history.filter(entry => entry.action === '設定を変更').length, 1);
    clientAction(comparison, 0, clearBrowser);
    clientAction(comparison, 0, request);
    clientAction(comparison, 1, request);
    assert.equal(a.result.address, ADDRESSES.A.old);
    assert.equal(a.result.reason, 'resolver');
    assert.equal(b.result.address, ADDRESSES.A.new);
    assert.equal(b.result.reason, 'authoritative');
    clientAction(comparison, 0, clearBrowser);
    assert.notEqual(b.browserHttp, null);
    sharedAction(comparison, advance, scenario === 'delegation' ? 240 : 120);
    assert.equal(a.time, b.time);
    clientAction(comparison, 0, request);
    assert.equal(a.result.address, ADDRESSES.A.new);
    assert.match(comparison.history[1].action, /利用者 A/);
    assert.ok(comparison.history.some(entry => entry.action.startsWith('利用者 B:')));
    assert.equal(comparison.history.filter(entry => entry.action.startsWith('時間を進める')).length, 1);
  }
});

test('negative cache is independent for each user and expires against the shared clock', () => {
  const comparison = createComparison('negative', 'AAAA');
  const [a, b] = comparison.clients;
  clientAction(comparison, 0, request);
  sharedAction(comparison, change);
  clientAction(comparison, 1, request);
  clientAction(comparison, 0, request);
  assert.equal(a.result.reason, 'negative-cache');
  assert.equal(b.result.address, ADDRESSES.AAAA.new);
  assert.equal(b.resolverNegative, null);
  sharedAction(comparison, advance, 120);
  clientAction(comparison, 0, request);
  assert.equal(a.result.address, ADDRESSES.AAAA.new);
  assert.equal(a.result.time, 120);
  assert.equal(b.result.time, 0);
});

test('result guidance distinguishes negative responses and updates after the record is added and the cache expires', () => {
  const state = createSimulation('negative', 'AAAA');
  assert.match(describeResult(state).next, /サイトにアクセス/);
  request(state);
  assert.match(describeResult(state).cause, /権威サーバー/);
  assert.match(describeResult(state).next, /AAAA レコードを追加/);
  change(state);
  request(state);
  assert.match(describeResult(state).cause, /ネガティブキャッシュ/);
  assert.match(describeResult(state).next, /残り時間は 120 秒/);
  advance(state, 120);
  assert.match(describeResult(state).cause, /ネガティブキャッシュ/);
  assert.match(describeResult(state).next, /期限切れ/);
  request(state);
  assert.match(describeResult(state).phenomenon, /新しいページ/);
});

test('result guidance follows the cache used and accounts for later cache clearing', () => {
  const state = createSimulation();
  request(state);
  change(state);
  request(state);
  assert.match(describeResult(state).cause, /HTTP キャッシュ/);
  assert.match(describeResult(state).next, /HTTP キャッシュのみ消去/);
  clearHttp(state);
  assert.doesNotMatch(describeResult(state).next, /HTTP キャッシュのみ消去/);
  request(state);
  assert.match(describeResult(state).cause, /ブラウザーの DNS キャッシュ/);
  assert.match(describeResult(state).next, /ブラウザーのキャッシュを消去/);
  clearBrowser(state);
  request(state);
  assert.match(describeResult(state).cause, /フルサービスリゾルバー/);
  assert.match(describeResult(state).next, /残り 120 秒/);
  advance(state, 120);
  assert.doesNotMatch(describeResult(state).next, /残り 120 秒/);
});

test('result guidance identifies a cached old delegation even after time advances', () => {
  const state = createSimulation('delegation');
  request(state);
  change(state);
  advance(state, 120);
  clearBrowser(state);
  request(state);
  assert.match(describeResult(state).cause, /古い委任先のキャッシュ/);
  assert.match(describeResult(state).wording, /変更前の委任先.*旧権威サーバー/);
  advance(state, 60);
  assert.match(describeResult(state).cause, /古い委任先のキャッシュ/);
});

test('address change keeps old cached answers until they expire for A and AAAA', () => {
  for (const type of ['A', 'AAAA']) {
    const state = createSimulation('address', type);
    request(state);
    change(state);
    request(state);
    assert.equal(state.result.source, 'HTTP キャッシュ');
    assert.equal(state.result.reason, 'http');
    clearBrowser(state);
    request(state);
    assert.equal(state.result.address, ADDRESSES[type].old);
    assert.equal(state.result.reason, 'resolver');
    advance(state, TTL.address);
    clearBrowser(state);
    request(state);
    assert.equal(state.result.address, ADDRESSES[type].new);
  }
});

test('cached delegation can fetch an old answer even after the address TTL expires', () => {
  const state = createSimulation('delegation');
  request(state);
  change(state);
  advance(state, TTL.address);
  clearBrowser(state);
  request(state);
  assert.equal(state.result.address, ADDRESSES.A.old);
  assert.equal(remaining(state.resolverDelegation, state.time), TTL.delegation - TTL.address);
  assert.equal(state.activities[2].actor, '旧権威サーバー');
  advance(state, TTL.delegation - TTL.address);
  clearBrowser(state);
  request(state);
  assert.equal(state.result.address, ADDRESSES.A.old);
  assert.equal(state.activities.some(activity => activity.actor.endsWith('権威サーバー')), false);
  advance(state, TTL.address - (TTL.delegation - TTL.address));
  clearBrowser(state);
  request(state);
  assert.equal(state.result.address, ADDRESSES.A.new);
  assert.deepEqual(state.activities.slice(1, 5).map(({ actor }) => actor), [
    'フルサービスリゾルバー', '親ゾーンの権威サーバー', 'フルサービスリゾルバー', '新権威サーバー'
  ]);
  assert.match(state.activities[2].text, /委任先として新権威サーバーを返しました/);
  assert.match(state.activities[3].text, /委任情報を 180 秒間キャッシュし、新権威サーバーに A を問い合わせます/);
});

test('browser DNS cache and HTTP cache are independent of resolver cache', () => {
  const state = createSimulation();
  request(state);
  change(state);
  advance(state, TTL.browserHttp);
  request(state);
  assert.equal(state.result.source, 'Web サーバー');
  assert.equal(state.result.address, ADDRESSES.A.old);
  assert.equal(remaining(state.browserDns, state.time), TTL.browserDns);
  assert.equal(remaining(state.resolverAddress, state.time), TTL.address - TTL.browserHttp);
  advance(state, TTL.browserDns);
  request(state);
  assert.equal(state.result.source, 'HTTP キャッシュ');
  clearBrowser(state);
  request(state);
  assert.equal(state.result.address, ADDRESSES.A.new);
});

test('clearing only HTTP cache exposes a browser DNS cache hit', () => {
  const state = createSimulation();
  request(state);
  change(state);
  clearHttp(state);
  request(state);
  assert.equal(state.result.address, ADDRESSES.A.old);
  assert.match(state.events[0], /HTTP キャッシュは空または期限切れです。DNS キャッシュは有効/);
  assert.equal(remaining(state.resolverAddress, state.time), TTL.address);
});

test('activity records include the actor that performed each operation', () => {
  const state = createSimulation();
  request(state);
  assert.equal(state.activities[0].actor, 'ブラウザー');
  change(state);
  assert.equal(state.activities[0].actor, 'DNS 管理者');
  clearBrowser(state);
  assert.equal(state.activities[0].actor, '利用者');
});

test('cache status and its corresponding action are in the same activity', () => {
  const state = createSimulation('delegation');
  request(state);
  assert.ok(state.activities.some(activity =>
    activity.actor === 'ブラウザー' &&
    /DNS キャッシュも空または期限切れです/.test(activity.text) &&
    /フルサービスリゾルバーに問い合わせます/.test(activity.text)
  ));
  clearBrowser(state);
  advance(state, TTL.address);
  clearBrowser(state);
  request(state);
  assert.ok(state.activities.some(activity =>
    activity.actor === 'フルサービスリゾルバー' &&
    /キャッシュは空または期限切れです/.test(activity.text) &&
    /旧権威サーバー）に問い合わせます/.test(activity.text)
  ));
});

test('address change does not mention parent delegation', () => {
  for (const type of ['A', 'AAAA']) {
    const state = createSimulation('address', type);
    for (let attempt = 0; attempt < 2; attempt++) {
      request(state);
      assert.ok(state.activities.some(activity =>
        activity.actor === 'フルサービスリゾルバー' &&
        activity.text === `${type} キャッシュは空または期限切れです。権威サーバーに ${type} を問い合わせます。`
      ));
      assert.ok(state.activities.every(({ actor, text }) => !/親ゾーン|委任|[旧新]権威サーバー/.test(`${actor} ${text}`)));
      if (attempt === 0) {
        change(state);
        advance(state, TTL.address);
        clearBrowser(state);
      }
    }
  }
});

test('delegation mode pairs address cache status with authority delegation', () => {
  const state = createSimulation('delegation');
  request(state);
  change(state);
  advance(state, TTL.address);
  clearBrowser(state);
  request(state);

  assert.ok(state.activities.some(activity =>
    activity.actor === 'フルサービスリゾルバー' &&
    /キャッシュは空または期限切れです/.test(activity.text) &&
    /委任キャッシュは有効なので/.test(activity.text) &&
    /旧権威サーバー）に問い合わせます/.test(activity.text)
  ));
});

test('authoritative answer identifies the resolver as the requester', () => {
  const state = createSimulation('address');
  request(state);

  assert.ok(state.activities.some(activity =>
    activity.actor === '権威サーバー' &&
    /フルサービスリゾルバーからの問い合わせに応答/.test(activity.text)
  ));
});

test('browser connects and fetches the page after a reset', () => {
  let state = createSimulation();
  state = createSimulation(state.scenario, state.type);
  request(state);

  assert.ok(state.activities.some(activity =>
    activity.actor === 'ブラウザー' &&
    /に接続し/.test(activity.text) &&
    /古いページを取得しました/.test(activity.text)
  ));
  assert.ok(state.activities.every(activity => activity.actor !== 'Web サーバー'));
});

test('DNS answer, forwarding and caching are logged once in order by their actors', () => {
  for (const [scenario, authority] of [['address', '権威サーバー'], ['delegation', '旧権威サーバー']]) {
    const state = createSimulation(scenario);
    request(state);
    const answerIndex = state.activities.findIndex(({ actor }) => actor === authority);
    const [answer, forward, receive] = state.activities.slice(answerIndex);
    assert.equal(answer.actor, authority);
    assert.doesNotMatch(answer.text, /キャッシュ|ブラウザー/);
    assert.equal(forward.actor, 'フルサービスリゾルバー');
    assert.match(forward.text, /応答を .* 秒間キャッシュし、ブラウザーに返しました/);
    assert.equal(receive.actor, 'ブラウザー');
    assert.match(receive.text, /DNS の応答.*を受け取り.*DNS キャッシュに/);
    assert.equal(state.activities.filter(({ text }) => text.includes('ブラウザーに返しました')).length, 1);

    clearBrowser(state);
    request(state);
    assert.deepEqual(state.activities.map(({ actor }) => actor), [
      'ブラウザー', 'フルサービスリゾルバー', 'ブラウザー', 'ブラウザー'
    ]);
    assert.match(state.activities[1].text, /キャッシュが有効です。.*ブラウザーに返しました/);
  }
});

test('each access identifies only the cache it actually used', () => {
  const state = createSimulation();
  request(state);
  assert.equal(state.cacheUsed, null);

  clearHttp(state);
  request(state);
  assert.equal(state.cacheUsed, 'browser-dns');

  advance(state, TTL.browserDns);
  assert.equal(state.cacheUsed, null);
  assert.equal(remaining(state.browserDns, state.time), 0);
  request(state);
  assert.equal(state.cacheUsed, 'browser-http');
  assert.equal(state.result.address, ADDRESSES.A.old);

  clearBrowser(state);
  assert.equal(state.cacheUsed, null);
  request(state);
  assert.equal(state.cacheUsed, 'resolver-address');

  change(state);
  assert.equal(state.cacheUsed, null);
});

test('a newly fetched delegation is not marked as a cache hit', () => {
  const state = createSimulation('delegation');
  request(state);
  assert.equal(state.cacheUsed, null);

  change(state);
  advance(state, TTL.address);
  request(state);
  assert.equal(state.cacheUsed, 'resolver-delegation');
  assert.equal(state.result.address, ADDRESSES.A.old);

  advance(state, TTL.address);
  request(state);
  assert.equal(state.cacheUsed, null);
  assert.equal(state.result.address, ADDRESSES.A.new);
});

test('negative cache continues to return NXDOMAIN after a record is added until its TTL expires', () => {
  for (const type of ['A', 'AAAA']) {
    const state = createSimulation('negative', type);
    request(state);
    assert.equal(state.result.reason, 'authoritative-nxdomain');
    assert.equal(state.resolverNegative.value, 'NXDOMAIN');
    assert.equal(remaining(state.resolverNegative, state.time), TTL.negative);
    assert.deepEqual(state.activities.map(({ actor }) => actor), [
      'ブラウザー', 'フルサービスリゾルバー', '権威サーバー', 'フルサービスリゾルバー'
    ]);

    request(state);
    assert.equal(state.changed, false);
    assert.equal(state.result.reason, 'negative-cache');
    assert.equal(state.cacheUsed, 'resolver-negative');

    change(state);
    clearBrowser(state);
    request(state);
    assert.equal(state.result.reason, 'negative-cache');
    assert.equal(state.cacheUsed, 'resolver-negative');
    assert.match(state.activities[1].text, /NXDOMAIN/);
    assert.equal(state.resolverNegative.value, 'NXDOMAIN');

    advance(state, TTL.negative);
    clearBrowser(state);
    request(state);
    assert.equal(state.result.address, ADDRESSES[type].new);
    assert.equal(state.result.reason, 'authoritative');
    assert.equal(state.resolverNegative, null);
    assert.ok(state.activities.some(({ actor, text }) =>
      actor === '権威サーバー' && text.includes(`${type} ${ADDRESSES[type].new}`)
    ));
  }
});

test('positive caches are used normally after the negative cache expires', () => {
  const state = createSimulation('negative');
  request(state);
  change(state);
  advance(state, TTL.negative);
  request(state);

  clearHttp(state);
  request(state);
  assert.equal(state.cacheUsed, 'browser-dns');
  assert.ok(state.activities.every(({ actor, text }) =>
    actor === 'ブラウザー' && !text.includes('問い合わせます')
  ));

  clearBrowser(state);
  request(state);
  assert.equal(state.cacheUsed, 'resolver-address');
  assert.equal(state.activities.filter(({ text }) => text.includes('問い合わせます')).length, 1);
});

test('activity history preserves operation order, timestamps and the original request trace', () => {
  const state = createSimulation();
  request(state);
  change(state);
  advance(state, TTL.address);
  request(state);

  assert.deepEqual(state.history.map(({ time, action }) => [time, action]), [
    [0, '準備完了'],
    [0, 'サイトにアクセス'],
    [0, '設定を変更'],
    [TTL.address, `時間を進める (+${TTL.address}秒)`],
    [TTL.address, 'サイトにアクセス']
  ]);
  assert.ok(state.history[1].activities.some(({ text }) => text.includes(ADDRESSES.A.old)));
  assert.ok(state.history.at(-1).activities.some(({ text }) => text.includes(ADDRESSES.A.new)));

  const reset = createSimulation(state.scenario, state.type);
  assert.deepEqual(reset.history.map(({ time, action }) => [time, action]), [[0, '準備完了']]);
});
