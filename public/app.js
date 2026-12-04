import { ADDRESSES, TTL, advance, change, clearBrowser, clearHttp, clientAction, createComparison, describeResult, remaining, request, sharedAction } from './simulation.js';

let comparison = createComparison();
let state = comparison.clients[0];
let renderedHistory;
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => document.querySelectorAll(selector);

function formatTime(seconds) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

function cacheRow(state, text, key) {
  const element = document.createElement('div');
  element.textContent = text;
  if (state.cacheUsed === key) {
    element.className = 'cache-used';
    const badge = document.createElement('span');
    badge.className = 'cache-used-badge';
    badge.textContent = key === 'resolver-delegation' ? '問い合わせ先の決定に使用' : '今回の表示に使用';
    element.append(' ', badge);
  }
  return element;
}

function cacheLine(state, entry, label, key, formatValue = value => value) {
  const seconds = remaining(entry, state.time);
  const status = seconds ? `${formatValue(entry.value)} · 残り ${seconds}秒` : (entry ? '期限切れ' : 'なし');
  return cacheRow(state, `${label}: ${status}`, key);
}

function render() {
  const isAddress = state.scenario === 'address';
  const isDelegation = state.scenario === 'delegation';
  const isNegative = state.scenario === 'negative';
  $('#scenario-title').textContent = isAddress
    ? 'サイトを別の Web サーバーに移転する'
    : isDelegation ? 'DNS の管理サービスを移行する' : '新しいサイトを公開したのに開けない';
  $('#scenario-description').textContent = isAddress
    ? 'Web サーバーの IP アドレスを変更し、同じ権威サーバー上の A / AAAA リソースレコードを更新します。'
    : isDelegation
      ? '親ゾーンの NS リソースレコードを変更します。この例では旧権威サーバーが古い応答、新権威サーバーが新しい応答を返します。'
      : '公開前にアクセスしたサイトが、DNS レコードの追加後もすぐに開けない場合を試します。';
  const steps = isNegative
    ? [
        '利用者 A が公開前にアクセスする',
        `「${state.type} レコードを追加する」を押す`,
        '利用者 A と B がそれぞれアクセスして比べる',
        '「+120秒」で時間を進め、利用者 A が再アクセスする'
      ]
    : [
        '利用者 A が「サイトにアクセス」する',
        '「設定を変更する」を押す',
        '利用者 A のブラウザーのキャッシュを消去し、A と B がそれぞれアクセスして比べる',
        isDelegation
          ? '「+120秒」を2回押して時間を進め、利用者 A が再アクセスする'
          : '「+120秒」で時間を進め、利用者 A が再アクセスする'
      ];
  $('#instruction-steps').replaceChildren(...steps.map(text => {
    const step = document.createElement('li');
    step.textContent = text;
    return step;
  }));
  $('#record-heading').innerHTML = isAddress
    ? '権威サーバーの <span>A/AAAA</span> リソースレコード'
    : isDelegation
      ? '親ゾーンの委任先と <span>A/AAAA</span> の応答例'
      : `権威サーバーの <span>${state.type}</span> リソースレコード`;
  $('#clock').textContent = formatTime(state.time);
  $('#record-description').textContent = isAddress
    ? ''
    : isDelegation
      ? '変更するのは親ゾーンの NS リソースレコードです。上の A / AAAA は移転時に変更するリソースレコードではなく、旧・新権威サーバーが返す応答の例です。このデモでは委任とグルーレコードを 1 つのキャッシュとして扱い、旧権威サーバーが古い応答を返し続ける場合を示します。'
      : `「${state.type} レコードを追加する」前は、このドメイン名は存在しません。権威サーバーの NXDOMAIN 応答に含まれる SOA 情報を使ったネガティブキャッシュを、このデモでは ${TTL.negative} 秒として簡略化しています。ブラウザー側の失敗結果キャッシュは扱いません。`;
  renderRecordDisplay(isAddress);
  comparison.clients.forEach((client, index) => renderVisitor(client, visitorPanels[index]));
  const [first, second] = comparison.clients.map(client => client.result);
  $('#comparison-summary').textContent = !first || !second
    ? '２人がそれぞれアクセスすると、結果を比較できます。'
    : first.notFound === second.notFound && first.address === second.address
      ? '２人の前回のアクセス結果は同じです。'
      : '２人の前回のアクセス結果は異なります。キャッシュとアクセス時刻を比べてみましょう。';
  $('#change').disabled = state.changed;
  $('#change span').textContent = isNegative
    ? state.changed ? 'レコード追加済み' : `${state.type} レコードを追加する`
    : state.changed ? '変更済み' : '設定を変更する';
  renderHistory();
  $$('[data-scenario]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.scenario === state.scenario)));
  $$('[data-type]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.type === state.type)));
}

function renderHistory() {
  const log = $('#events');
  if (renderedHistory !== comparison.history) {
    log.replaceChildren();
    renderedHistory = comparison.history;
  }
  for (const { time, action, activities } of comparison.history.slice(log.childElementCount)) {
    const group = document.createElement('div');
    const heading = document.createElement('h3');
    heading.className = 'event-group-heading';
    const timestamp = document.createElement('time');
    timestamp.dateTime = `PT${time}S`;
    timestamp.textContent = formatTime(time);
    heading.append(timestamp, ` ${action}`);
    const list = document.createElement('ol');
    activities.forEach((activity, index) => list.append(activityItem(activity, index)));
    group.append(heading, list);
    log.append(group);
    log.scrollTop = log.scrollHeight - group.offsetHeight;
  }
}

function activityItem(activity, index) {
  const item = document.createElement('li');
  const number = document.createElement('span');
  number.className = 'event-number';
  number.textContent = String(index + 1).padStart(2, '0');
  const actor = document.createElement('span');
  actor.className = 'event-actor';
  actor.textContent = activity.actor;
  const content = document.createElement('div');
  content.className = 'event-content';
  const text = document.createElement('p');
  text.textContent = activity.text;
  content.append(text);
  item.append(number, actor, content);
  return item;
}

function renderVisitor(state, panel) {
  const $panel = selector => panel.querySelector(selector);
  const browserCache = [
    cacheLine(state, state.browserHttp, 'HTTP', 'browser-http', value => value.page),
    cacheLine(state, state.browserDns, '名前解決結果', 'browser-dns')
  ];
  $panel('[data-browser-cache]').replaceChildren(...browserCache);
  const resolverCache = [cacheLine(state, state.resolverAddress, state.type, 'resolver-address')];
  if (state.scenario === 'negative') {
    resolverCache.unshift(cacheLine(state, state.resolverNegative, 'ネガティブキャッシュ', 'resolver-negative'));
  }
  if (state.scenario === 'delegation') {
    resolverCache.push(cacheLine(state, state.resolverDelegation, '委任先', 'resolver-delegation', value => value === 'old' ? '旧権威' : '新権威'));
  }
  $panel('[data-resolver-cache]').replaceChildren(...resolverCache);

  const preview = $panel('[data-web-preview]');
  const result = state.result;
  const description = describeResult(state);
  $panel('[data-result-heading]').textContent = result ? `前回のアクセス結果 (${formatTime(result.time)})` : '前回のアクセス結果';
  $panel('[data-result-phenomenon]').textContent = description.phenomenon;
  $panel('[data-result-cause]').textContent = description.cause;
  $panel('[data-result-next]').textContent = description.next;
  $panel('[data-wording-tip]').hidden = !description.wording;
  $panel('[data-result-wording]').textContent = description.wording || '';
  if (result?.notFound) {
    preview.classList.remove('focus-path');
    preview.dataset.page = 'not-found';
    $panel('[data-preview-status]').textContent = 'NXDOMAIN';
    $panel('[data-preview-page]').textContent = 'サイトが見つかりません';
    $panel('[data-preview-address]').textContent = 'ドメイン名が存在しません';
    return;
  }
  const isNew = result?.address === ADDRESSES[state.type].new;
  const page = result ? (isNew ? 'new' : 'old') : 'waiting';
  preview.classList.toggle('focus-path', page !== 'waiting' && page !== preview.dataset.page);
  preview.dataset.page = page;

  if (!result) {
    $panel('[data-preview-status]').textContent = '未アクセス';
    $panel('[data-preview-page]').textContent = 'Waiting...';
    $panel('[data-preview-address]').textContent = 'サイトにアクセスすると表示例が更新されます。';
    return;
  }

  $panel('[data-preview-status]').textContent = result.source === 'HTTP キャッシュ'
    ? 'HTTP キャッシュ'
    : 'Web サーバーから取得';
  const pageLabel = isNew ? 'New page' : 'Old page';
  $panel('[data-preview-page]').textContent = pageLabel;
  $panel('[data-preview-address]').textContent = `${state.type} ${result.address}`;
}

function line(text) {
  const element = document.createElement('div');
  element.textContent = text;
  return element;
}

function renderRecordDisplay(isAddress) {
  if (state.scenario === 'negative') {
    const row = line(state.changed
      ? `${state.type} ${ADDRESSES[state.type].new} (TTL ${TTL.address}秒) · 追加済み`
      : 'ドメイン名が存在しません');
    $('#record-display').replaceChildren(row);
    return;
  }
  const values = ['A', 'AAAA'].flatMap(type => {
    if (!isAddress) {
      return [
        [type, ADDRESSES[type].old, '旧権威', state.changed],
        [type, ADDRESSES[type].new, '新権威', !state.changed]
      ];
    }
    const isNew = state.changed && type === state.type;
    return [[type, ADDRESSES[type][isNew ? 'new' : 'old'], isNew ? '変更後' : '現在', false]];
  });
  const delegation = isAddress
    ? []
    : [line(`親ゾーンの現在の委任先: ${state.changed ? '新' : '旧'}権威`)];
  $('#record-display').replaceChildren(...delegation, ...values.map(([type, address, status, inactive]) => {
    const row = document.createElement('div');
    row.className = 'record-row';
    const typeLabel = document.createElement('strong');
    typeLabel.textContent = type;
    const addressLabel = document.createElement('span');
    addressLabel.textContent = `${address} (TTL ${TTL.address}秒)`;
    if (inactive) addressLabel.className = 'record-address-inactive';
    const statusLabel = document.createElement('small');
    statusLabel.textContent = status;
    row.append(typeLabel, addressLabel, statusLabel);
    return row;
  }));
}

function setScenarioOptionsVisible(visible) {
  $('#scenario-options').hidden = !visible;
  $('#scenario-toggle').setAttribute('aria-expanded', String(visible));
  $('#scenario-toggle').innerHTML = visible ? '選択内容を隠す <span>↑</span>' : '選択内容を再表示 <span>↓</span>';
}

function resetComparison(scenario, type) {
  comparison = createComparison(scenario, type);
  state = comparison.clients[0];
}

const visitorPanels = ['A', 'B'].map((name, index) => {
  const panel = $('#visitor-template').content.firstElementChild.cloneNode(true);
  panel.setAttribute('aria-label', `利用者 ${name}`);
  panel.querySelector('[data-visitor-label]').textContent = `利用者 ${name} / VISITOR ${name}`;
  panel.querySelector('[data-visitor-heading]').textContent = `利用者 ${name} の環境`;
  for (const [selector, action] of [
    ['[data-request]', request],
    ['[data-clear-http]', clearHttp],
    ['[data-clear]', clearBrowser]
  ]) {
    panel.querySelector(selector).addEventListener('click', () => {
      clientAction(comparison, index, action);
      render();
    });
  }
  $('#visitors').append(panel);
  return panel;
});

$('#scenario-toggle').addEventListener('click', () => {
  setScenarioOptionsVisible($('#scenario-options').hidden);
});
$('#change').addEventListener('click', () => { sharedAction(comparison, change); render(); });
$('#reset').addEventListener('click', () => { resetComparison(state.scenario, state.type); render(); });
$$('[data-advance]').forEach(button => button.addEventListener('click', () => { sharedAction(comparison, advance, Number(button.dataset.advance)); render(); }));
$$('[data-scenario]').forEach(button => button.addEventListener('click', () => {
  resetComparison(button.dataset.scenario, state.type);
  render();
  setScenarioOptionsVisible(false);
}));
$$('[data-type]').forEach(button => button.addEventListener('click', () => {
  resetComparison(state.scenario, button.dataset.type);
  render();
  setScenarioOptionsVisible(true);
}));
render();
