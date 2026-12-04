export const TTL = { browserDns: 30, browserHttp: 90, address: 120, delegation: 180, negative: 120 };
export const ADDRESSES = {
  A: { old: '192.0.2.10', new: '192.0.2.20' },
  AAAA: { old: '2001:db8::10', new: '2001:db8::20' }
};

export function createSimulation(scenario = 'address', type = 'A') {
  const state = {
    scenario, type, time: 0, changed: false,
    browserDns: null, browserHttp: null, resolverAddress: null, resolverDelegation: null, resolverNegative: null,
    result: null, cacheUsed: null,
    history: []
  };
  setActivities(state, '準備完了', [{ actor: 'シミュレーター', text: 'まず「サイトにアクセス」を押してキャッシュを作りましょう。' }]);
  return state;
}

export function createComparison(scenario = 'address', type = 'A') {
  const clients = [createSimulation(scenario, type), createSimulation(scenario, type)];
  return { clients, history: [clients[0].history[0]] };
}

export function sharedAction(comparison, action, ...args) {
  const historyLength = comparison.clients[0].history.length;
  for (const client of comparison.clients) action(client, ...args);
  if (comparison.clients[0].history.length > historyLength) {
    comparison.history.push(comparison.clients[0].history.at(-1));
  }
}

export function clientAction(comparison, index, action) {
  const client = comparison.clients[index];
  action(client);
  const entry = client.history.at(-1);
  comparison.history.push({ ...entry, action: `利用者 ${index === 0 ? 'A' : 'B'}: ${entry.action}` });
}

function setActivities(state, action, activities, cacheUsed = null) {
  state.activities = activities;
  state.events = activities.map(activity => activity.text);
  state.cacheUsed = cacheUsed;
  state.history.push({ time: state.time, action, activities });
}

function valid(entry, time) {
  return entry && entry.expires > time;
}

export function remaining(entry, time) {
  return entry ? Math.max(0, entry.expires - time) : 0;
}

export function describeResult(state) {
  const result = state.result;
  if (!result) {
    return {
      phenomenon: 'まだアクセスしていません。',
      cause: 'アクセス後に、表示の理由を確認できます。',
      next: '「サイトにアクセス」を押してください。'
    };
  }
  if (result.notFound) {
    const seconds = remaining(state.resolverNegative, state.time);
    return {
      phenomenon: 'サイトが見つかりませんでした。',
      cause: result.reason === 'negative-cache'
        ? '「名前が存在しない」という応答がフルサービスリゾルバーのネガティブキャッシュから返されました。'
        : '権威サーバーから「名前が存在しない」という応答が返り、フルサービスリゾルバーに保存されました。',
      wording: state.changed
        ? result.reason === 'negative-cache'
          ? '「名前が存在しない」という以前の応答が、フルサービスリゾルバーのキャッシュから返されました。'
          : '前回のアクセスでは、権威サーバーから「名前が存在しない」という応答が返されました。'
        : null,
      next: !state.changed
        ? `「${state.type} レコードを追加する」を押して、もう一度アクセスしてください。`
        : seconds
          ? `ネガティブキャッシュの残り時間は ${seconds} 秒です。時間を進めて期限切れ後に再アクセスしてください。`
          : 'ネガティブキャッシュは期限切れです。もう一度アクセスしてください。'
    };
  }

  const isNew = result.address === ADDRESSES[state.type].new;
  let cause;
  let wording;
  if (result.reason === 'http') {
    cause = 'ブラウザーの HTTP キャッシュに保存されたページを表示しました。このアクセスでは DNS に問い合わせていません。';
    wording = 'ブラウザーの HTTP キャッシュに保存されたページが表示されました。';
  } else if (result.reason === 'browser-dns') {
    cause = 'ブラウザーの DNS キャッシュに保存された IP アドレスを使ってページを取得しました。';
    wording = `ブラウザーの DNS キャッシュに保存された${isNew ? '新しい' : '変更前の'} IP アドレスが使われました。`;
  } else if (result.reason === 'resolver') {
    cause = 'フルサービスリゾルバーのキャッシュに保存された IP アドレスを使ってページを取得しました。';
    wording = `フルサービスリゾルバーが、キャッシュに保存された${isNew ? '新しい' : '変更前の'} IP アドレスを返しました。`;
  } else {
    cause = result.cachedOldDelegation
      ? '古い委任先のキャッシュを使って旧権威サーバーに問い合わせ、IP アドレスを取得しました。'
      : '権威サーバーから IP アドレスを取得してページを表示しました。';
    wording = result.cachedOldDelegation
      ? 'キャッシュに残った変更前の委任先を使い、旧権威サーバーから IP アドレスを取得しました。'
      : `権威サーバーから${isNew ? '新しい' : '変更前の'} IP アドレスを取得しました。`;
  }

  let next;
  if (!state.changed) {
    next = '「設定を変更する」を押して、もう一度アクセスしてください。';
  } else if (isNew) {
    next = '新しいページを確認できました。キャッシュの状態やアクティビティも確認してみましょう。';
  } else if (result.reason === 'http' && remaining(state.browserHttp, state.time)) {
    next = '「HTTP キャッシュのみ消去」後に再アクセスすると、DNS キャッシュの状態を確認できます。';
  } else if (result.reason === 'browser-dns' && remaining(state.browserHttp, state.time)) {
    next = '「ブラウザーのキャッシュを消去」後に再アクセスすると、フルサービスリゾルバーの応答を確認できます。';
  } else if (result.reason === 'resolver' && remaining(state.resolverAddress, state.time)) {
    next = `フルサービスリゾルバーのキャッシュは残り ${remaining(state.resolverAddress, state.time)} 秒です。期限切れ後にブラウザーのキャッシュを消去し、再アクセスしてください。`;
    if (state.scenario === 'delegation') {
      next += ' 委任先のキャッシュによっては、再び古い応答を取得することがあります。';
    }
  } else {
    next = 'ブラウザーのキャッシュを消去して再アクセスし、DNS の応答を確認してください。';
  }
  return {
    phenomenon: isNew ? '新しいページが表示されました。' : '変更前のページが表示されました。',
    cause,
    wording: state.changed ? wording : null,
    next
  };
}

export function change(state) {
  if (state.changed) return;
  state.changed = true;
  setActivities(state, state.scenario === 'negative' ? `${state.type} レコードを追加` : '設定を変更', [{
    actor: 'DNS 管理者',
    text: state.scenario === 'address'
      ? `Web サーバーの IP アドレスの変更に合わせ、権威サーバーの ${state.type} リソースレコードを更新しました。既存のキャッシュは書き換わりません。`
      : state.scenario === 'delegation'
        ? '親ゾーンの NS リソースレコードを変更し、新しい権威サーバーに委任しました。旧委任先をキャッシュしているフルサービスリゾルバーは、その期限が切れるまで旧権威サーバーに問い合わせることがあります。'
        : `権威サーバーに ${state.type} リソースレコードを追加しました。すでに保存されたネガティブキャッシュは書き換わりません。`
  }]);
}

export function advance(state, seconds) {
  state.time += seconds;
  setActivities(state, `時間を進める (+${seconds}秒)`, [{
    actor: '利用者',
    text: `シミュレーションの時計を ${seconds} 秒進めました。期限切れのキャッシュは必要に応じて次のアクセス時に再取得されます。`
  }]);
}

export function clearBrowser(state) {
  state.browserDns = null;
  state.browserHttp = null;
  setActivities(state, 'ブラウザーのキャッシュを消去', [{
    actor: '利用者',
    text: 'ブラウザーの DNS キャッシュと HTTP キャッシュを消去しました。フルサービスリゾルバーのキャッシュには影響しません。'
  }]);
}

export function clearHttp(state) {
  state.browserHttp = null;
  setActivities(state, 'HTTP キャッシュのみ消去', [{
    actor: '利用者',
    text: 'ブラウザーの HTTP キャッシュだけを消去しました。DNS キャッシュには影響しません。'
  }]);
}

export function request(state) {
  const action = 'サイトにアクセス';
  const activities = [];
  if (valid(state.browserHttp, state.time)) {
    state.result = { ...state.browserHttp.value, source: 'HTTP キャッシュ', reason: 'http', time: state.time };
    setActivities(state, action, [{
      actor: 'ブラウザー',
      text: 'HTTP キャッシュが有効です。DNS 問い合わせやサーバーへの通信をせず、保存されたページを表示しました。'
    }], 'browser-http');
    return;
  }

  let address;
  let cacheReason = 'authoritative';
  let cacheUsed = null;
  let cachedOldDelegation = false;
  const httpMiss = 'HTTP キャッシュは空または期限切れです。';
  if (valid(state.browserDns, state.time)) {
    address = state.browserDns.value;
    cacheReason = 'browser-dns';
    cacheUsed = 'browser-dns';
    const text = `${httpMiss}DNS キャッシュは有効なので、保存されている ${address} を使います。`;
    activities.push({ actor: 'ブラウザー', text });
  } else {
    const text = `${httpMiss}DNS キャッシュも空または期限切れです。フルサービスリゾルバーに問い合わせます。`;
    activities.push({ actor: 'ブラウザー', text });
    if (state.scenario === 'negative' && valid(state.resolverNegative, state.time)) {
      state.result = { notFound: true, source: 'フルサービスリゾルバー', reason: 'negative-cache', time: state.time };
      activities.push({ actor: 'フルサービスリゾルバー', text: `ネガティブキャッシュが有効です。保存されている「ドメイン名が存在しない（NXDOMAIN）」という応答をブラウザーに返しました。残り ${remaining(state.resolverNegative, state.time)} 秒です。` });
      setActivities(state, action, activities, 'resolver-negative');
      return;
    } else if (state.scenario === 'negative' && !state.changed) {
      activities.push({ actor: 'フルサービスリゾルバー', text: 'ネガティブキャッシュは空または期限切れです。権威サーバーに問い合わせます。' });
      activities.push({ actor: '権威サーバー', text: '問い合わせられたドメイン名は存在しません。NXDOMAIN と SOA 情報を返しました。' });
      state.resolverNegative = { value: 'NXDOMAIN', expires: state.time + TTL.negative };
      activities.push({ actor: 'フルサービスリゾルバー', text: `NXDOMAIN 応答をネガティブキャッシュに ${TTL.negative} 秒間保存し、ブラウザーに返しました。` });
      state.result = { notFound: true, source: '権威サーバー', reason: 'authoritative-nxdomain', time: state.time };
      setActivities(state, action, activities);
      return;
    } else if (valid(state.resolverAddress, state.time)) {
      address = state.resolverAddress.value;
      cacheReason = 'resolver';
      cacheUsed = 'resolver-address';
      const text = `${state.type} キャッシュが有効です。保存されている ${address} をブラウザーに返しました。`;
      activities.push({ actor: 'フルサービスリゾルバー', text });
    } else {
      let authorityLabel = '権威サーバー';
      let isNew = state.changed;
      const addressMiss = `${state.type} キャッシュは空または期限切れです。`;
      if (state.scenario !== 'delegation') {
        state.resolverNegative = null;
        activities.push({ actor: 'フルサービスリゾルバー', text: `${addressMiss}権威サーバーに ${state.type} を問い合わせます。` });
      } else {
        const cachedDelegation = valid(state.resolverDelegation, state.time);
        const authority = cachedDelegation ? state.resolverDelegation.value : (state.changed ? 'new' : 'old');
        authorityLabel = authority === 'old' ? '旧権威サーバー' : '新権威サーバー';
        isNew = state.changed && authority === 'new';
        if (cachedDelegation) {
          cacheUsed = 'resolver-delegation';
          cachedOldDelegation = authority === 'old';
          activities.push({ actor: 'フルサービスリゾルバー', text: `${addressMiss}委任キャッシュは有効なので、保存されている委任先（${authorityLabel}）に問い合わせます。` });
        } else {
          state.resolverDelegation = { value: authority, expires: state.time + TTL.delegation };
          activities.push({ actor: 'フルサービスリゾルバー', text: `${addressMiss}委任キャッシュも空または期限切れです。親ゾーンの権威サーバーに委任先を問い合わせます。` });
          activities.push({ actor: '親ゾーンの権威サーバー', text: `フルサービスリゾルバーからの問い合わせに応答し、委任先として${authorityLabel}を返しました。` });
          activities.push({ actor: 'フルサービスリゾルバー', text: `受け取った委任情報を ${TTL.delegation} 秒間キャッシュし、${authorityLabel}に ${state.type} を問い合わせます。` });
        }
      }
      address = ADDRESSES[state.type][isNew ? 'new' : 'old'];
      activities.push({ actor: authorityLabel, text: `フルサービスリゾルバーからの問い合わせに応答し、${state.type} ${address} を返しました。` });
      state.resolverAddress = { value: address, expires: state.time + TTL.address };
      activities.push({ actor: 'フルサービスリゾルバー', text: `受け取った応答を ${TTL.address} 秒間キャッシュし、ブラウザーに返しました。` });
    }
    state.browserDns = { value: address, expires: state.time + TTL.browserDns };
    const browserCacheText = `DNS の応答 ${address} を受け取り、この情報をブラウザーの DNS キャッシュに ${TTL.browserDns} 秒間保存します。`;
    activities.push({ actor: 'ブラウザー', text: browserCacheText });
  }
  const pageAge = address === ADDRESSES[state.type].new ? '新しい' : '古い';
  const page = `${pageAge}サーバー`;
  state.result = { address, page, source: 'Web サーバー', reason: cacheReason, cachedOldDelegation, time: state.time };
  state.browserHttp = { value: { address, page }, expires: state.time + TTL.browserHttp };
  const text = `Web サーバーの IP アドレス ${address} に接続し、${pageAge}ページを取得しました。このページを HTTP キャッシュに ${TTL.browserHttp} 秒間保存します。`;
  activities.push({ actor: 'ブラウザー', text });
  setActivities(state, action, activities, cacheUsed);
}
