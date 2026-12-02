const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const source = fs.readFileSync(require('node:path').join(__dirname, '../Program.cs'), 'utf8');
const match = source.match(/var script = \$\$"""\s*([\s\S]*?)\s*""";/);
assert.ok(match, 'WebView bridge script was found');

async function run(payload, fetchImpl) {
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Bridge did not respond')), 1000);
    payload.expectedOrigin ??= 'https://gateway.test';
    const script = match[1].replace('{{payload}}', JSON.stringify(payload));
    const context = { location: { origin: 'https://gateway.test' }, fetch: fetchImpl, window: { chrome: { webview: { postMessage: value => { clearTimeout(timer); resolve(value); } } } } };
    vm.runInNewContext(script, context);
  });
}

(async () => {
  const list = await run({ requestId: '1', method: 'GET', path: '/@warpgate/api/auth/web-auth-requests', body: null }, async (path, options) => {
    assert.equal(path, '/@warpgate/api/auth/web-auth-requests');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
    return { status: 200, text: async () => '[{"identification_string":"test"}]' };
  });
  assert.equal(list.status, 200); assert.equal(list.body[0].identification_string, 'test');
  const decision = await run({ requestId: '2', method: 'POST', path: '/approval', body: { scope: 'Once' } }, async (_, options) => {
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.equal(options.body, '{"scope":"Once"}');
    return { status: 200, text: async () => '' };
  });
  assert.equal(decision.status, 200); assert.equal(decision.body, null);
  const remembered = await run({requestId:'remember',method:'POST',path:'/approval',body:{scope:'Target'}}, async (_, options) => {
    assert.equal(options.body, '{"scope":"Target"}');
    return {status:200,text:async () => ''};
  });
  assert.equal(remembered.status,200);
  const failure = await run({ requestId: '3', method: 'GET', path: '/approval', body: null }, async () => { throw new Error('offline'); });
  assert.equal(failure.status, 0);
  const mismatch = await run({requestId:'4',method:'POST',path:'/approval',body:{scope:'Once'},expectedOrigin:'https://other.test'}, async () => { throw new Error('must not fetch'); });
  assert.equal(mismatch.status, 0);
  for (const status of [401,403,404,409,500]) {
    const result = await run({requestId:'race',method:'POST',path:'/approval',body:null}, async (_, options) => {
      assert.equal(options.body, undefined);
      return {status, text:async () => 'not json'};
    });
    assert.equal(result.status,status); assert.equal(result.body,null);
  }
  console.log('Bridge smoke tests passed (GET, Once, reject, origin mismatch, offline, HTTP errors).');
})().catch(error => { console.error(error); process.exitCode = 1; });
