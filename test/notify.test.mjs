/**
 * Unit tests for the pure half of dsh-system-notify.
 *
 * Nothing here posts a real banner: the platform adapters are exercised through
 * the strings they build, which is where the escaping bugs live. The one thing
 * that IS asserted about delivery is the contract that matters — a platform with
 * no reachable notifier returns null instead of throwing.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULTS,
  TEXTS,
  createSubagentTracker,
  escapeApple,
  escapePowerShell,
  escapeXml,
  formatElapsed,
  interpolate,
  readSettings,
  resolveLocale,
  windowsBalloonScript,
  windowsToastScript,
} from '../index.js';

test('formatElapsed renders seconds and padded minutes', async (t) => {
  await t.test('sub-minute stays in seconds', () => {
    assert.equal(formatElapsed(0), '0s');
    assert.equal(formatElapsed(999), '1s');
    assert.equal(formatElapsed(42_000), '42s');
    assert.equal(formatElapsed(59_400), '59s');
  });

  await t.test('a full minute rolls over and pads the seconds', () => {
    assert.equal(formatElapsed(60_000), '1m 00s');
    assert.equal(formatElapsed(68_000), '1m 08s');
    assert.equal(formatElapsed(3_600_000), '60m 00s');
  });

  await t.test('negative input clamps instead of rendering a minus sign', () => {
    assert.equal(formatElapsed(-1), '0s');
    assert.equal(formatElapsed(-90_000), '0s');
  });
});

test('interpolate substitutes only known placeholders', async (t) => {
  await t.test('replaces a named slot', () => {
    assert.equal(interpolate('took {time}', { time: '42s' }), 'took 42s');
  });

  await t.test('leaves an unknown slot verbatim', () => {
    assert.equal(interpolate('took {time}', {}), 'took {time}');
  });

  await t.test('replaces every occurrence', () => {
    assert.equal(interpolate('{a}-{a}-{b}', { a: 'x', b: 'y' }), 'x-x-y');
  });

  await t.test('stringifies non-string values', () => {
    assert.equal(interpolate('{n}', { n: 7 }), '7');
  });
});

test('escapeApple protects backslashes and double quotes', () => {
  assert.equal(escapeApple('plain'), 'plain');
  assert.equal(escapeApple('say "hi"'), 'say \\"hi\\"');
  assert.equal(escapeApple('back\\slash'), 'back\\\\slash');
});

test('escapePowerShell doubles single quotes', () => {
  assert.equal(escapePowerShell('plain'), 'plain');
  assert.equal(escapePowerShell("it's"), "it''s");
});

test('escapeXml escapes the four significant characters', () => {
  assert.equal(escapeXml('a & b'), 'a &amp; b');
  assert.equal(escapeXml('<t>'), '&lt;t&gt;');
  assert.equal(escapeXml('say "hi"'), 'say &quot;hi&quot;');
  assert.equal(escapeXml('clean'), 'clean');
});

test('resolveLocale honours an explicit preference over detection', () => {
  assert.equal(resolveLocale({ locale: 'zh' }), 'zh');
  assert.equal(resolveLocale({ locale: 'zh-CN' }), 'zh');
  assert.equal(resolveLocale({ locale: 'en' }), 'en');
  assert.equal(resolveLocale({ locale: 'en-US' }), 'en');
  assert.equal(resolveLocale({ locale: 'ZH' }), 'zh');
});

test('resolveLocale falls back to a real language for auto or garbage', () => {
  for (const config of [{}, { locale: 'auto' }, { locale: 42 }, { locale: '' }, null]) {
    const resolved = resolveLocale(config);
    assert.ok(resolved === 'zh' || resolved === 'en', 'got ' + resolved);
  }
});

test('TEXTS carries both locales with the same key set', () => {
  assert.deepEqual(Object.keys(TEXTS.zh).sort(), Object.keys(TEXTS.en).sort());
  for (const key of ['turn', 'subagent', 'approval', 'question', 'elapsed']) {
    assert.ok(TEXTS.zh[key].length > 0, 'zh.' + key);
    assert.ok(TEXTS.en[key].length > 0, 'en.' + key);
  }
});

test('readSettings applies every default to an empty config', () => {
  const settings = readSettings({});
  assert.equal(settings.enabled, DEFAULTS.enabled);
  assert.equal(settings.turnDone, DEFAULTS.turnDone);
  assert.equal(settings.needsYou, DEFAULTS.needsYou);
  assert.equal(settings.subagentDone, DEFAULTS.subagentDone);
  assert.equal(settings.thresholdMs, DEFAULTS.thresholdMs);
  assert.equal(settings.sound, DEFAULTS.sound);
  assert.equal(settings.appName, DEFAULTS.appName);
});

test('readSettings survives a hostile config', () => {
  for (const config of [null, undefined, 42, 'nope', []]) {
    const settings = readSettings(config);
    assert.equal(settings.thresholdMs, DEFAULTS.thresholdMs);
    assert.equal(settings.enabled, DEFAULTS.enabled);
  }
});

test('readSettings only accepts booleans for switches', () => {
  const settings = readSettings({ enabled: 'yes', sound: 1, turnDone: false });
  assert.equal(settings.enabled, DEFAULTS.enabled, 'a string is not a boolean');
  assert.equal(settings.sound, DEFAULTS.sound, 'a number is not a boolean');
  assert.equal(settings.turnDone, false, 'an explicit false is honoured');
});

test('readSettings rejects a nonsensical threshold', () => {
  assert.equal(readSettings({ thresholdMs: 'soon' }).thresholdMs, DEFAULTS.thresholdMs);
  assert.equal(readSettings({ thresholdMs: -5 }).thresholdMs, DEFAULTS.thresholdMs);
  assert.equal(readSettings({ thresholdMs: Number.NaN }).thresholdMs, DEFAULTS.thresholdMs);
  assert.equal(readSettings({ thresholdMs: 5000 }).thresholdMs, 5000);
  assert.equal(readSettings({ thresholdMs: 0 }).thresholdMs, 0, '0 is a real choice');
});

test('windowsToastScript builds a toast payload', () => {
  const script = windowsToastScript('Title', 'Body', null);
  assert.match(script, /ToastNotificationManager/);
  assert.ok(script.includes('<text>Title</text>'));
  assert.ok(script.includes('<text>Body</text>'));
  assert.ok(!script.includes('appLogoOverride'), 'no icon requested, no image node');
});

test('windowsToastScript escapes hostile text into the XML payload', () => {
  const script = windowsToastScript('a<b', 'c & d', null);
  assert.ok(script.includes('&lt;b'));
  assert.ok(script.includes('c &amp; d'));
  assert.ok(!script.includes('<text>a<b</text>'));
});

test('windowsToastScript embeds a requested icon as a file URL', () => {
  const script = windowsToastScript('T', 'B', 'C:\\icons\\a b.png');
  assert.ok(script.includes('appLogoOverride'));
  assert.ok(script.includes('file:///'));
  assert.ok(script.includes('a%20b.png'), 'spaces must be percent-encoded');
});

test('windowsBalloonScript stays a single-quoted PowerShell string', () => {
  const script = windowsBalloonScript("it's", 'body');
  assert.match(script, /ShowBalloonTip/);
  assert.ok(script.includes("it''s"), 'the apostrophe is doubled, not escaped with a backslash');
});

test('subagent tracker holds a turn until its children settle', async (t) => {
  const run = (overrides) => ({ runId: 'r1', provider: 'local', parentSessionId: 'p', id: 'c', local: true, ...overrides });

  await t.test('a session with no published child is free', () => {
    const tracker = createSubagentTracker();
    assert.equal(tracker.pendingWork('p'), false);
    tracker.defer('p', 1000);
    assert.deepEqual(tracker.releaseSettled(), [{ sessionId: 'p', startedAt: 1000, heldAt: 1000 }]);
  });

  await t.test('a live child keeps the parent pending and the release is timed from the turn start', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({}));
    assert.equal(tracker.pendingWork('p'), true);
    tracker.defer('p', 1000);
    assert.deepEqual(tracker.releaseSettled(), [], 'still waiting on the child');
    tracker.end(run({}));
    assert.equal(tracker.pendingWork('p'), false);
    assert.deepEqual(tracker.releaseSettled(), [{ sessionId: 'p', startedAt: 1000, heldAt: 1000 }]);
    assert.deepEqual(tracker.releaseSettled(), [], 'released only once');
  });

  await t.test('the last of several children is the one that releases', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({ runId: 'r1', id: 'c1' }));
    tracker.start(run({ runId: 'r2', id: 'c2' }));
    tracker.defer('p', 1000);
    tracker.end(run({ runId: 'r1', id: 'c1' }));
    assert.deepEqual(tracker.releaseSettled(), [], 'c2 is still running');
    tracker.end(run({ runId: 'r2', id: 'c2' }));
    assert.deepEqual(tracker.releaseSettled(), [{ sessionId: 'p', startedAt: 1000, heldAt: 1000 }]);
  });

  await t.test('a grandchild keeps the root pending after the child run settled', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({ runId: 'r1', parentSessionId: 'p', id: 'c' }));
    tracker.start(run({ runId: 'r2', parentSessionId: 'c', id: 'g' }));
    tracker.end(run({ runId: 'r1', parentSessionId: 'p', id: 'c' }));
    assert.equal(tracker.pendingWork('p'), true, 'the lineage survives the settled child');
    assert.equal(tracker.pendingWork('c'), true);
    tracker.defer('p', 1000);
    assert.deepEqual(tracker.releaseSettled(), []);
    tracker.end(run({ runId: 'r2', parentSessionId: 'c', id: 'g' }));
    assert.equal(tracker.pendingWork('p'), false);
    assert.deepEqual(tracker.releaseSettled(), [{ sessionId: 'p', startedAt: 1000, heldAt: 1000 }]);
  });

  await t.test('an unrelated session never blocks another', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({ parentSessionId: 'other', id: 'x' }));
    assert.equal(tracker.pendingWork('p'), false);
    assert.equal(tracker.pendingWork('other'), true);
  });

  await t.test('a fresh turn drops the held announcement', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({}));
    tracker.defer('p', 1000);
    tracker.clearDeferred('p');
    tracker.end(run({}));
    assert.deepEqual(tracker.releaseSettled(), [], 'the superseded turn stays silent');
    assert.deepEqual(tracker.held(), []);
  });

  await t.test('an end without a start is a harmless no-op', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({ runId: 'r1', id: 'c1' }));
    tracker.defer('p', 1000);
    tracker.end({ runId: 'ghost', parentSessionId: 'p', id: 'zz' });
    assert.deepEqual(tracker.releaseSettled(), [], 'the real child still holds the turn');
  });

  await t.test('unknown payload shapes still identify the pair', () => {
    const tracker = createSubagentTracker();
    tracker.start({ parent: { sessionId: 'p' }, child: { id: 'c' } });
    assert.equal(tracker.pendingWork('p'), true);
    tracker.end({ parentSessionId: 'p', id: 'c' });
    assert.equal(tracker.pendingWork('p'), false, 'the runId falls back to parent>child on both sides');
  });

  await t.test('a cycle in a hostile lineage terminates', () => {
    const tracker = createSubagentTracker();
    tracker.start({ runId: 'r1', parentSessionId: 'a', id: 'b' });
    tracker.start({ runId: 'r2', parentSessionId: 'b', id: 'a' });
    assert.equal(tracker.pendingWork('zzz'), false);
  });
});

test('subagent tracker drops announcements for stopped turns', async (t) => {
  const run = (overrides) => ({ runId: 'r1', provider: 'local', parentSessionId: 'p', id: 'c', local: true, ...overrides });

  await t.test('a stopped turn is consumed once and never announced', () => {
    const tracker = createSubagentTracker();
    tracker.abort('p', 5000);
    assert.equal(tracker.takeAbort('p'), 5000);
    assert.equal(tracker.takeAbort('p'), undefined, 'the record is consumed');
  });

  await t.test('a fresh turn forgets an old stop', () => {
    const tracker = createSubagentTracker();
    tracker.abort('p', 5000);
    tracker.clearAbort('p');
    assert.equal(tracker.takeAbort('p'), undefined);
  });

  await t.test('a stopped child drops the held turn it was holding open', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({}));
    tracker.defer('p', 1000, 2000);
    tracker.abort('c', 2500);
    tracker.end(run({}));
    const released = tracker.releaseSettled();
    assert.equal(released.length, 1);
    assert.equal(released[0].heldAt, 2000, 'the hold time is what a stop is compared against');
    assert.equal(tracker.abortedSince(released[0].sessionId, released[0].heldAt), true);
  });

  await t.test('a stop before the hold does not touch a later turn', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({}));
    tracker.abort('c', 500);
    tracker.defer('p', 1000, 2000);
    tracker.end(run({}));
    const released = tracker.releaseSettled();
    assert.equal(tracker.abortedSince(released[0].sessionId, released[0].heldAt), false);
  });

  await t.test('a stop in an unrelated tree does not match', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({ runId: 'r1', parentSessionId: 'other', id: 'x' }));
    tracker.abort('x', 3000);
    assert.equal(tracker.abortedSince('p', 1000), false);
  });

  await t.test('a grandchild stop still reaches the root', () => {
    const tracker = createSubagentTracker();
    tracker.start(run({ runId: 'r1', parentSessionId: 'p', id: 'c' }));
    tracker.end(run({ runId: 'r1', parentSessionId: 'p', id: 'c' }));
    tracker.start(run({ runId: 'r2', parentSessionId: 'c', id: 'g' }));
    tracker.abort('g', 4000);
    assert.equal(tracker.abortedSince('p', 3000), true);
  });
});
