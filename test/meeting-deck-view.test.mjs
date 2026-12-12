// 会议现场视图（#280/#283）：跟随/自由浏览按钮和未质疑名单不要盖住质疑卡。只读源码，避免把布局回退成覆盖层。
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const deck = readFileSync('web/src/deck.tsx', 'utf8');
const css = readFileSync('web/src/styles.css', 'utf8');
assert.match(deck, /const \[free, setFree\] = useState\(false\)/);
assert.match(deck, /const shown: Pos = !free && follow && remote \? remote : pos/);
assert.match(deck, /自由浏览/);
assert.match(deck, /跟随讲者/);
assert.match(deck, /setFree\(true\)/);
assert.match(deck, /setFree\(false\)/);
assert.match(deck, /organizer && m\.open && !free/);
const asideAt = deck.indexOf('<aside className="dk-side">');
const stageAt = deck.indexOf('<div className="dk-stage" onClick={stageClick}>');
assert.ok(asideAt > 0 && stageAt > asideAt);
const sideRule = css.match(/\.dk-side\{[^}]*\}/)?.[0] ?? '';
assert.doesNotMatch(sideRule, /position:absolute/);
assert.match(sideRule, /position:relative/);
console.log('meeting-deck-view: 10 assertions passed');
