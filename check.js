// Self-check for the pure logic in app.js. Run: node check.js
const assert = require("assert");
const { sanitizeSpoken, splitLongScene, splitScript, buildPayload, validateAndFix, LIMITS, QC_PARAMS, qcOverall, qcVerdict } = require("./app.js");

// word-for-word: splitScript never adds, drops, or reorders a single word
const para = w => `${w} `.repeat(4).trim() + ".";  // ~200 char paragraph
const raw = "Analyse the data features in MS Excel\n" + para("companies work on many types of data and statistics") + "\n" + para("machine learning studies data and makes predictions") + "\n" + para("so take advantage of this facility today");
const scenes = splitScript(raw);
assert.ok(scenes.length >= 2, "should split into multiple scenes");
assert.ok(scenes[0].length >= 120, "short title line merges into the first real scene");
scenes.forEach(s => assert.ok(s.length <= 1400));
assert.deepStrictEqual(scenes.join(" ").split(/\s+/), sanitizeSpoken(raw).split(/\s+/), "every word preserved, in order");

// sanitize: markdown + emoji stripped, words kept
assert.strictEqual(sanitizeSpoken("**Excel** is _great_! 🎉 See [docs](http://x.y)."), "Excel is great! See docs.");

// split: long text -> every part within limit, no words lost
const long = ("The Analyze Data feature studies your worksheet and answers plain questions. " .repeat(60)).trim();
const parts = splitLongScene(long, LIMITS.sceneChars);
assert.ok(parts.length > 1);
parts.forEach(p => assert.ok(p.length <= LIMITS.sceneChars, `part too long: ${p.length}`));
assert.strictEqual(parts.join(" ").split(/\s+/).length, long.split(/\s+/).length);

// build + validate: clamps, drops bad emotion, fixes bad hex, splits long scenes
const gen = {
  title: "T".repeat(150),
  scenes: [
    { input_text: "Short scene. 😀", emotion: "Angry", speed: 9, background_color: "blueish" },
    { input_text: long, emotion: "Friendly", speed: 1.0, background_color: "#0F1E2E" },
  ],
};
const built = buildPayload(gen, {
  character: { kind: "avatar", id: "Abigail_expressive_2024112501" },
  voiceId: "26b2064088674c80b1e5fc5ab1a068eb",
  avatarStyle: "normal", width: 1280, height: 720, caption: false, bgOverride: "", emotionOK: true,
});
const { payload, report, errors } = validateAndFix(built);
assert.strictEqual(errors, 0, JSON.stringify(report, null, 2));
assert.strictEqual(payload.title.length, LIMITS.title);
assert.ok(payload.video_inputs.length > 2, "long scene should be split");
payload.video_inputs.forEach(vi => {
  assert.ok(vi.voice.input_text.length <= LIMITS.sceneChars);
  assert.ok(vi.voice.speed >= LIMITS.speed[0] && vi.voice.speed <= LIMITS.speed[1]);
  assert.ok(/^#[0-9a-fA-F]{6}$/.test(vi.background.value));
  assert.ok(!("emotion" in vi.voice) || ["Excited", "Friendly", "Serious", "Soothing", "Broadcaster"].includes(vi.voice.emotion));
});
assert.strictEqual(payload.video_inputs[0].voice.speed, 1.5, "speed 9 clamps to 1.5");
assert.ok(!("emotion" in payload.video_inputs[0].voice), "invalid emotion dropped");

// placeholder mode (no HeyGen key): generates cleanly with a swap-later note, never a blocking error
const ph = validateAndFix(buildPayload(
  { title: "x", scenes: [{ input_text: "Hi there, welcome back.", emotion: "Friendly", speed: 1, background_color: "#101214" }] },
  { character: { kind: "avatar", id: "YOUR_AVATAR_ID" }, voiceId: "YOUR_VOICE_ID", avatarStyle: "normal", width: 1280, height: 720, emotionOK: true }));
assert.strictEqual(ph.errors, 0, "placeholders must not block generation");
assert.ok(ph.report.some(r => r.level === "fix" && r.msg.includes("YOUR_AVATAR_ID")));
assert.ok(ph.report.some(r => r.level === "fix" && r.msg.includes("YOUR_VOICE_ID")));

// missing ids -> blocking errors
const bad = validateAndFix(buildPayload({ title: "x", scenes: [{ input_text: "hi", speed: 1 }] },
  { character: { kind: "avatar", id: "" }, voiceId: "", avatarStyle: "normal", width: 1280, height: 720 }));
assert.ok(bad.errors >= 2, "missing avatar_id and voice_id must block");

// voice without emotion support -> emotion removed
const em = validateAndFix(
  { title: "x", dimension: { width: 1280, height: 720 }, video_inputs: [{
    character: { type: "avatar", avatar_id: "a", avatar_style: "normal" },
    voice: { type: "text", voice_id: "v1", input_text: "hello there", speed: 1, emotion: "Friendly" },
    background: { type: "color", value: "#101214" } }] },
  { voiceEmotion: new Map([["v1", false]]) });
assert.ok(!("emotion" in em.payload.video_inputs[0].voice));

// QC gate: weights sum to 100, weighted overall, verdict rules
assert.strictEqual(QC_PARAMS.reduce((n, p) => n + p.weight, 0), 100, "QC weights must sum to 100");
assert.strictEqual(qcOverall(QC_PARAMS.map(p => ({ id: p.id, score: 100 }))), 100);
assert.strictEqual(qcOverall(QC_PARAMS.map(p => ({ id: p.id, score: 500 }))), 100, "scores clamp to 100");
assert.strictEqual(qcOverall([{ id: "hook", score: 100 }]), 15, "missing parameters score 0");
assert.strictEqual(qcOverall([{ id: "nonsense", score: 100 }]), 0, "unknown ids ignored");
assert.strictEqual(qcVerdict(100, []).cls, "pass");
assert.strictEqual(qcVerdict(100, [{ severity: "critical" }]).cls, "fail", "any critical rejects regardless of score");
assert.strictEqual(qcVerdict(95, [{ severity: "major" }]).cls, "revise", "any major forces revision");
assert.strictEqual(qcVerdict(84, []).cls, "revise");
assert.strictEqual(qcVerdict(85, [{ severity: "minor" }]).cls, "pass", "minors alone don't block");
assert.strictEqual(qcVerdict(59, []).cls, "fail");

console.log("all checks passed");
