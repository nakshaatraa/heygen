/* Prompt Desk — HeyGen JSON prompt studio. Core logic + UI (no dependencies). */

// ---------- HeyGen API constraints (docs.heygen.com, v2/video/generate) ----------
const LIMITS = { sceneChars: 1500, maxScenes: 50, speed: [0.5, 1.5], pitch: [-50, 50], title: 100 };
const EMOTIONS = ["Excited", "Friendly", "Serious", "Soothing", "Broadcaster"];
const STYLES = ["normal", "circle", "closeUp"];
const HEX = /^#[0-9a-fA-F]{6}$/;
const DEFAULT_BG = "#101214";
const PLACEHOLDER_AVATAR = "YOUR_AVATAR_ID";   // used when no HeyGen key: prompt still generates, render blocks
const PLACEHOLDER_VOICE = "YOUR_VOICE_ID";

const SYSTEM_PROMPT = `You are a video director preparing a script for a HeyGen AI-avatar video. Convert the user's raw script into broadcast-ready narration, split into scenes.

RULES FOR input_text (the exact words the avatar speaks):
- Plain spoken prose only. No markdown, no emojis, no asterisks, no headings, no stage directions, no "Scene 1:" labels, no camera notes.
- Rewrite for the ear: short sentences, contractions, active voice. Preserve the original meaning and every key fact; cut filler and repetition.
- Punctuation is pacing: commas and full stops create natural pauses. At most one ellipsis (...) per scene for a deliberate beat.
- Keep product names as written (e.g. "Excel"). Expand abbreviations the way they should be spoken aloud.
- Each scene is 40 to 90 words and MUST stay under 1400 characters.
- The first scene opens with a hook. The last scene closes with a clear takeaway or call to action.
- Use 3 to 8 scenes unless the script is very short (then fewer).

FOR EACH SCENE ALSO CHOOSE:
- emotion: exactly one of Excited, Friendly, Serious, Soothing, Broadcaster. Match it to that scene's content.
- speed: a number from 0.9 to 1.1. Default 1.0; use 0.95 or lower for dense or technical passages.
- background_color: a 6-digit hex color like #0F1E2E. Pick one professional palette for the whole video and keep scenes consistent, with at most subtle variation.

Also produce "title": a plain descriptive video title under 80 characters.
Output only JSON matching the response schema.`;

// Word-for-word mode: scene text is fixed client-side, Gemini only directs delivery.
const DIRECTOR_PROMPT = `You are a video director. The user gives you numbered scenes for a HeyGen avatar video. The spoken text of each scene is FIXED — you cannot change, reorder, or drop it. Your only job is delivery direction.

FOR EACH SCENE, IN ORDER, CHOOSE:
- emotion: exactly one of Excited, Friendly, Serious, Soothing, Broadcaster. Match it to that scene's content.
- speed: a number from 0.9 to 1.1. Default 1.0; use 0.95 or lower for dense or technical passages.
- background_color: a 6-digit hex color like #0F1E2E. Pick one professional palette for the whole video and keep scenes consistent, with at most subtle variation.

Also produce "title": a plain descriptive video title under 80 characters.
Return exactly one direction per scene, in the same order. Output only JSON matching the response schema.`;

const DIRECTOR_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING", description: "Video title, under 80 characters" },
    directions: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          emotion: { type: "STRING", description: "One of: Excited, Friendly, Serious, Soothing, Broadcaster" },
          speed: { type: "NUMBER", description: "Speaking speed, 0.9 to 1.1" },
          background_color: { type: "STRING", description: "6-digit hex color, e.g. #0F1E2E" }
        },
        required: ["emotion", "speed", "background_color"]
      }
    }
  },
  required: ["title", "directions"]
};

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING", description: "Video title, under 80 characters" },
    scenes: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          input_text: { type: "STRING", description: "Spoken narration for this scene, plain prose, under 1400 characters" },
          emotion: { type: "STRING", description: "One of: Excited, Friendly, Serious, Soothing, Broadcaster" },
          speed: { type: "NUMBER", description: "Speaking speed, 0.9 to 1.1" },
          background_color: { type: "STRING", description: "6-digit hex color, e.g. #0F1E2E" }
        },
        required: ["input_text", "emotion", "speed", "background_color"]
      }
    }
  },
  required: ["title", "scenes"]
};

// ---------- pure helpers ----------
function sanitizeSpoken(text) {
  return String(text || "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")            // markdown links -> label
    .replace(/[*_`#>~]/g, "")                            // markdown marks
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "") // emoji
    .replace(/\s+/g, " ")
    .trim();
}

function clamp(n, lo, hi, dflt) {
  n = Number(n);
  if (!isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}

// Split text into chunks <= max chars, preferring sentence boundaries, then spaces.
function splitLongScene(text, max) {
  max = max || LIMITS.sceneChars;
  text = String(text).trim();
  if (text.length <= max) return [text];
  const sentences = text.match(/[^.!?…]+[.!?…]+["')\]]?\s*|[^.!?…]+$/g) || [text];
  const parts = [];
  let cur = "";
  const push = () => { if (cur.trim()) parts.push(cur.trim()); cur = ""; };
  for (let s of sentences) {
    while (s.length > max) {                              // single monster sentence: hard split on space
      const cut = s.lastIndexOf(" ", max - 1);
      const head = s.slice(0, cut > 0 ? cut : max).trim();
      push(); parts.push(head);
      s = s.slice(cut > 0 ? cut : max).trim();
    }
    if ((cur + s).length > max) push();
    cur += s;
  }
  push();
  return parts;
}

// Deterministic scene split for word-for-word mode: paragraphs -> scenes,
// tiny fragments merged forward, long paragraphs split at sentence boundaries.
function splitScript(text) {
  const paras = String(text).split(/\n+/).map(sanitizeSpoken).filter(Boolean);
  const merged = [];
  paras.forEach(p => {
    if (merged.length && (merged[merged.length - 1].length < 120 || p.length < 120)
        && (merged[merged.length - 1] + " " + p).length <= 1400) {
      merged[merged.length - 1] += " " + p;
    } else merged.push(p);
  });
  const scenes = [];
  merged.forEach(p => splitLongScene(p, 1400).forEach(t => scenes.push(t)));
  return scenes;
}

function estDuration(payload) {
  const words = payload.video_inputs.reduce((n, vi) => n + (vi.voice.input_text || "").split(/\s+/).filter(Boolean).length, 0);
  const secs = Math.round(words / 2.5);
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

// Assemble a HeyGen v2 /video/generate payload from Gemini output + real IDs from the UI.
function buildPayload(gen, opts) {
  const scenes = (gen.scenes || []).map(s => {
    const character = opts.character.kind === "talking_photo"
      ? { type: "talking_photo", talking_photo_id: opts.character.id }
      : { type: "avatar", avatar_id: opts.character.id, avatar_style: opts.avatarStyle || "normal" };
    const voice = { type: "text", voice_id: opts.voiceId, input_text: sanitizeSpoken(s.input_text), speed: s.speed };
    if (opts.emotionOK && EMOTIONS.includes(s.emotion)) voice.emotion = s.emotion;
    return { character, voice, background: { type: "color", value: opts.bgOverride || s.background_color || DEFAULT_BG } };
  });
  return {
    title: String(gen.title || "Untitled video"),
    caption: !!opts.caption,
    dimension: { width: opts.width, height: opts.height },
    video_inputs: scenes
  };
}

// Validate + auto-fix a payload against every documented HeyGen constraint.
// ctx.voiceEmotion: optional Map(voice_id -> bool emotion support).
// Returns { payload, report:[{level:'ok'|'fix'|'err', msg}], errors }.
function validateAndFix(payload, ctx) {
  ctx = ctx || {};
  const rep = [];
  const fix = m => rep.push({ level: "fix", msg: m });
  const err = m => rep.push({ level: "err", msg: m });
  const ok = m => rep.push({ level: "ok", msg: m });
  const p = JSON.parse(JSON.stringify(payload || {}));

  if (typeof p.title !== "string" || !p.title.trim()) { p.title = "Untitled video"; fix("missing title, set to “Untitled video”"); }
  if (p.title.length > LIMITS.title) { p.title = p.title.slice(0, LIMITS.title).trim(); fix(`title trimmed to ${LIMITS.title} characters`); }
  p.caption = !!p.caption;

  const d = p.dimension || {};
  if (!Number.isInteger(d.width) || !Number.isInteger(d.height) || d.width < 1 || d.height < 1) {
    p.dimension = { width: 1280, height: 720 }; fix("invalid dimension, set to 1280×720");
  }

  if (!Array.isArray(p.video_inputs) || p.video_inputs.length === 0) {
    err("no scenes (video_inputs is empty)");
    return { payload: p, report: rep, errors: 1 };
  }

  const out = [];
  let phAvatar = false, phVoice = false;
  p.video_inputs.forEach((vi, i) => {
    const n = i + 1;
    vi = vi || {};
    const ch = vi.character || {};
    if (ch.type === "talking_photo") {
      if (!ch.talking_photo_id) err(`scene ${n}: talking_photo_id is missing`);
    } else {
      ch.type = "avatar";
      if (ch.avatar_id === PLACEHOLDER_AVATAR) phAvatar = true;
      else if (!ch.avatar_id) err(`scene ${n}: avatar_id is missing — pick an avatar in Cast & stage`);
      if (!STYLES.includes(ch.avatar_style)) { ch.avatar_style = "normal"; fix(`scene ${n}: avatar_style set to “normal”`); }
    }
    vi.character = ch;

    const v = vi.voice || {};
    v.type = "text";
    if (v.voice_id === PLACEHOLDER_VOICE) phVoice = true;
    else if (!v.voice_id) err(`scene ${n}: voice_id is missing — pick a voice in Cast & stage`);
    const clean = sanitizeSpoken(v.input_text);
    if (clean !== String(v.input_text || "").trim()) fix(`scene ${n}: stripped markdown/emoji from spoken text`);
    if (!clean) { err(`scene ${n}: spoken text is empty`); v.input_text = ""; }
    const spd = clamp(v.speed, LIMITS.speed[0], LIMITS.speed[1], 1);
    if (v.speed !== undefined && Number(v.speed) !== spd) fix(`scene ${n}: speed ${v.speed} clamped to ${spd}`);
    v.speed = spd;
    if (v.pitch !== undefined) {
      const pit = Math.round(clamp(v.pitch, LIMITS.pitch[0], LIMITS.pitch[1], 0));
      if (Number(v.pitch) !== pit) fix(`scene ${n}: pitch clamped to ${pit}`);
      v.pitch = pit;
    }
    if (v.emotion !== undefined) {
      if (!EMOTIONS.includes(v.emotion)) { fix(`scene ${n}: unknown emotion “${v.emotion}” removed`); delete v.emotion; }
      else if (ctx.voiceEmotion && ctx.voiceEmotion.has(v.voice_id) && !ctx.voiceEmotion.get(v.voice_id)) {
        fix(`scene ${n}: emotion removed — this voice doesn't support emotions`); delete v.emotion;
      }
    }
    vi.voice = v;

    let bg = vi.background;
    if (!bg || !bg.type) { bg = { type: "color", value: DEFAULT_BG }; fix(`scene ${n}: background set to solid ${DEFAULT_BG}`); }
    if (bg.type === "color" && !HEX.test(String(bg.value || ""))) { bg.value = DEFAULT_BG; fix(`scene ${n}: invalid background color, set to ${DEFAULT_BG}`); }
    vi.background = bg;

    const parts = splitLongScene(v.input_text, LIMITS.sceneChars);
    if (parts.length > 1) fix(`scene ${n}: ${v.input_text.length} chars exceeds ${LIMITS.sceneChars}, split into ${parts.length} scenes`);
    parts.forEach(t => {
      const copy = JSON.parse(JSON.stringify(vi));
      copy.voice.input_text = t;
      out.push(copy);
    });
  });
  p.video_inputs = out;

  if (out.length > LIMITS.maxScenes) err(`${out.length} scenes exceeds HeyGen's limit of ${LIMITS.maxScenes}`);
  if (phAvatar) fix(`avatar_id is the placeholder ${PLACEHOLDER_AVATAR} — swap in a real id only if you render on HeyGen`);
  if (phVoice) fix(`voice_id is the placeholder ${PLACEHOLDER_VOICE} — swap in a real id only if you render on HeyGen`);

  const errors = rep.filter(r => r.level === "err").length;
  if (!errors) {
    ok(`${out.length} scene${out.length > 1 ? "s" : ""}, every spoken block under ${LIMITS.sceneChars} chars`);
    ok(`estimated runtime ≈ ${estDuration(p)}`);
  }
  return { payload: p, report: rep, errors };
}

// ---------- Quality control: agency rubric ----------
// The 10 parameters a content agency QC gate actually checks, weighted by how
// often each one gets a script bounced by a client. Weights sum to 100.
const QC_PARAMS = [
  { id: "hook",       name: "Hook & retention",          weight: 15, desc: "Does the opening grab attention in the first ~5 seconds of speech? Is there a reason to keep watching through the middle? Does it end strong instead of trailing off?" },
  { id: "clarity",    name: "Clarity & readability",     weight: 15, desc: "Written for the ear: short sentences, active voice, one idea per sentence, jargon explained or removed, easy to follow on FIRST listen with no ability to re-read." },
  { id: "grammar",    name: "Grammar & language",        weight: 10, desc: "Grammar, spelling, punctuation, tense consistency, subject-verb agreement, wrong or awkward word choices, unidiomatic phrasing." },
  { id: "structure",  name: "Structure & flow",          weight: 10, desc: "Logical progression, smooth transitions between ideas, no abrupt jumps, no repetition or padding, appropriate scene/paragraph lengths." },
  { id: "tone",       name: "Tone & brand voice",        weight: 10, desc: "Tone is consistent throughout and matches the content type and any brand/style guidelines given. No jarring register shifts." },
  { id: "audience",   name: "Audience fit",              weight: 10, desc: "Vocabulary, examples, assumed knowledge and cultural references match the stated target audience." },
  { id: "accuracy",   name: "Factual accuracy & claims", weight: 10, desc: "Flag statements that are wrong, outdated, exaggerated, unverifiable, or that need a source or disclaimer: statistics, superlatives, guarantees, competitor claims." },
  { id: "cta",        name: "Message & CTA",             weight:  5, desc: "One clear core message. A specific takeaway or call to action. No competing asks." },
  { id: "compliance", name: "Compliance & sensitivity",  weight: 10, desc: "No defamatory, discriminatory, or culturally insensitive language. No third-party brand/copyright risk. Medical, financial or legal claims carry proper caution. Platform-safe." },
  { id: "delivery",   name: "TTS & delivery readiness",  weight:  5, desc: "Reads well for an AI-avatar text-to-speech voice: numbers, dates, symbols and abbreviations written the way they should be spoken; no tongue-twisters; no stage directions, markdown or emoji leaking into narration." },
];

// Weighted 0-100 overall from Gemini's per-parameter scores. Missing params score 0.
function qcOverall(params) {
  params = Array.isArray(params) ? params : [];
  let total = 0;
  QC_PARAMS.forEach(p => {
    const r = params.find(x => x && x.id === p.id);
    total += p.weight * clamp(r && r.score, 0, 100, 0);
  });
  return Math.round(total / 100);
}

// Hard agency gate: any critical issue rejects regardless of score.
function qcVerdict(overall, issues) {
  issues = Array.isArray(issues) ? issues : [];
  if (overall < 60 || issues.some(i => i && i.severity === "critical")) return { label: "Rejected — do not produce", cls: "fail" };
  if (overall < 85 || issues.some(i => i && i.severity === "major")) return { label: "Needs revision", cls: "revise" };
  return { label: "Approved for production", cls: "pass" };
}

if (typeof module !== "undefined") {
  module.exports = { sanitizeSpoken, splitLongScene, splitScript, buildPayload, validateAndFix, LIMITS, EMOTIONS, QC_PARAMS, qcOverall, qcVerdict };
}

// ---------- UI (browser only) ----------
if (typeof document !== "undefined") {

  const SAMPLE_SCRIPT = `Analyse the data features in MS Excel
No matter what the company is, it works on many types of data, statistics, complex information, and so on. From the number of deposits to the number of sales of different products! Microsoft Excel is a tool for this. But the more complex the data, the more difficult it is to work on it. Data analysis is difficult and time-consuming. But artificial intelligence has helped me. A special feature called Analyze Data in Microsoft Excel just like its name makes the work of analyzing data very easy and even in a jiffy!
The data analysis facility analyzes your data and lets you know if there are any errors or inaccuracies in it. With this facility, you can get answers to simple questions based on data even if you do not know any formulas.
This feature automatically suggests a chart or visualisation of any opportunities in the data. In this, the summary of the data is shown not only in figures but also in a very easy-to-understand manner. If something unnatural appears in the data, it is also shown that it allows the user to make corrections.
Let us look at an example of how to use the analyze data feature in MS Excel. Here we are working on an Excel worksheet. Once you enable the feature, the data will be displayed on your screen. In this, if you ask any questions based on your data, you will see how easily the data analysis facility answers it. You can also add charts, graphs, and other elements to an Excel worksheet and analyze them. Isn't it great?
A variety of AI technologies are used to analyse data. Machine learning studies data and makes predictions. Predictive analysis also helps in making predictions based on data. Natural language processing technology allows you to interact with Excel in a very natural way without having to use complex formulas or SQL queries. Automated data visualisation is a technology used to convert data into a visual form. Anomaly detection algorithms detect any anomaly in the data.
So, guys, take advantage of this data analysis facility in Excel and make your work easier. It is jokingly said that Excel is a numbers game; the addition of data analysis to this numbers game is a number feature, isn't it?`;

  const $ = id => document.getElementById(id);
  let AVATARS = [], PHOTOS = [], VOICES = [];
  let pollTimer = null, tcTimer = null, t0 = 0;

  // ----- persistence -----
  const PERSIST = ["gemKey", "gemModel", "hgKey", "avSel", "voSel", "styleSel", "dimSel", "bgOverride", "fidelitySel", "budget", "budgetUnit", "qcSource", "qcType", "qcAudience", "qcGuide"];
  function saveState() { PERSIST.forEach(id => { try { localStorage.setItem("pd_" + id, $(id).value); } catch (e) {} }); }
  function loadState() {
    PERSIST.forEach(id => { const v = localStorage.getItem("pd_" + id); if (v) $(id).value = v; });
    // Google retired the Gemini 1.x/2.x models — migrate stale saved values.
    if (/^gemini-[12]\./.test($("gemModel").value)) { $("gemModel").value = "gemini-3.5-flash"; saveState(); }
  }

  // ----- API helpers (via local proxy: /gm -> Gemini, /hg -> HeyGen) -----
  async function gemini(userText, sysPrompt, schema, temperature) {
    const model = ($("gemModel").value || "gemini-3.5-flash").trim();
    const r = await fetch(`/gm/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": $("gemKey").value.trim() },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: sysPrompt }] },
        contents: [{ role: "user", parts: [{ text: userText }] }],
        generationConfig: { temperature: temperature === undefined ? 0.6 : temperature, responseMimeType: "application/json", responseSchema: schema }
      })
    });
    const j = await r.json();
    if (j.error) throw new Error(`Gemini: ${j.error.message || JSON.stringify(j.error)}`);
    const txt = j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts
      ? j.candidates[0].content.parts.map(p => p.text || "").join("") : "";
    if (!txt) throw new Error("Gemini returned an empty response" + (j.candidates && j.candidates[0] ? ` (finishReason: ${j.candidates[0].finishReason})` : ""));
    return JSON.parse(txt);
  }

  async function heygen(path, opts) {
    opts = opts || {};
    opts.headers = Object.assign({ "x-api-key": $("hgKey").value.trim(), accept: "application/json" }, opts.headers || {});
    const r = await fetch("/hg" + path, opts);
    const j = await r.json().catch(() => ({}));
    if (j.error) throw new Error(`HeyGen: ${j.error.message || j.error.detail || JSON.stringify(j.error)}`);
    if (!r.ok) throw new Error(`HeyGen: ${j.message || r.status + " " + r.statusText}`);
    return j.data || j;
  }

  // ----- casting list -----
  function fillSelect(sel, groups, q) {
    q = (q || "").toLowerCase();
    const prev = sel.value;
    sel.innerHTML = "";
    groups.forEach(([label, items, val, txt]) => {
      const hits = items.filter(it => txt(it).toLowerCase().includes(q));
      if (!hits.length) return;
      const og = document.createElement("optgroup");
      og.label = `${label} (${hits.length})`;
      hits.forEach(it => {
        const o = document.createElement("option");
        o.value = val(it); o.textContent = txt(it);
        og.appendChild(o);
      });
      sel.appendChild(og);
    });
    if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
    sel.dispatchEvent(new Event("change"));
  }

  function fillAvatars(q) {
    fillSelect($("avSel"), [
      ["Avatars", AVATARS, a => "avatar:" + a.avatar_id, a => `${a.avatar_name}${a.gender ? " · " + a.gender : ""}`],
      ["Talking photos", PHOTOS, p => "tp:" + p.talking_photo_id, p => p.talking_photo_name || p.talking_photo_id]
    ], q);
  }
  function fillVoices(q) {
    fillSelect($("voSel"), [
      ["Voices", VOICES, v => v.voice_id, v => `${v.name} · ${v.language || "?"}${v.gender ? " · " + v.gender : ""}${voiceEmotionOK(v) ? " · emotions" : ""}`]
    ], q);
  }
  const voiceEmotionOK = v => v && (v.emotion_support === true || v.support_emotion === true);
  const selectedVoice = () => VOICES.find(v => v.voice_id === $("voSel").value);
  function selectedCharacter() {
    const val = $("avSel").value || "";
    const [kind, ...rest] = val.split(":");
    return { kind: kind === "tp" ? "talking_photo" : "avatar", id: rest.join(":") };
  }

  async function loadCast() {
    if (!$("hgKey").value.trim()) { setStatus("setupStatus", "err", "Add your HeyGen API key first."); return; }
    setStatus("setupStatus", "busy", "Loading avatars and voices from your HeyGen account…");
    try {
      const [av, vo] = await Promise.all([heygen("/v2/avatars"), heygen("/v2/voices")]);
      AVATARS = av.avatars || [];
      PHOTOS = av.talking_photos || [];
      VOICES = vo.voices || [];
      fillAvatars($("avFilter").value); fillVoices($("voFilter").value);
      setStatus("setupStatus", "ok", `Loaded ${AVATARS.length} avatars, ${PHOTOS.length} talking photos, ${VOICES.length} voices. IDs in your prompt are now guaranteed real.`);
    } catch (e) { setStatus("setupStatus", "err", e.message); }
  }

  function showAvatarPreview() {
    const { kind, id } = selectedCharacter();
    const item = kind === "talking_photo" ? PHOTOS.find(p => p.talking_photo_id === id) : AVATARS.find(a => a.avatar_id === id);
    const url = item && (item.preview_image_url || item.preview_url);
    $("avPreview").src = url || "";
    $("avPreview").style.display = url ? "block" : "none";
  }
  function showVoicePreview() {
    const v = selectedVoice();
    const a = $("voPreview");
    if (v && v.preview_audio) { a.src = v.preview_audio; a.style.display = "block"; } else { a.removeAttribute("src"); a.style.display = "none"; }
  }

  // ----- status + report rendering -----
  function setStatus(id, level, msg) {
    const el = $(id);
    el.className = "status " + level;
    el.innerHTML = (level === "busy" ? '<span class="dot pulse"></span>' : "") + escapeHtml(msg);
  }
  const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function renderReport(report) {
    const box = $("report");
    box.style.display = "block";
    const mark = { ok: "✓", fix: "✎", err: "✕" };
    box.innerHTML = report.map(r => `<div class="rep ${r.level}"><span>${mark[r.level]}</span>${escapeHtml(r.msg)}</div>`).join("")
      || '<div class="rep ok"><span>✓</span>payload is clean, nothing to fix</div>';
  }

  function currentCtx() {
    const m = new Map();
    VOICES.forEach(v => m.set(v.voice_id, voiceEmotionOK(v)));
    return m.size ? { voiceEmotion: m } : {};
  }

  // ----- generate prompt -----
  async function generatePrompt() {
    const script = $("script").value.trim();
    if (!script) return setStatus("genStatus", "err", "Paste a script first.");
    if (!$("gemKey").value.trim()) return setStatus("genStatus", "err", "Add your Gemini API key in Setup.");
    // No HeyGen key needed to generate: fall back to placeholder IDs.
    const cast = selectedCharacter().id ? selectedCharacter() : { kind: "avatar", id: PLACEHOLDER_AVATAR };
    const voiceId = $("voSel").value || PLACEHOLDER_VOICE;

    const budget = parseInt($("budget").value, 10) || 0;
    const unit = $("budgetUnit").value === "words" ? "words" : "chars";
    const unitLabel = unit === "chars" ? "character" : "word";
    const verbatim = $("fidelitySel").value === "verbatim";
    if (budget && verbatim)
      return setStatus("genStatus", "err", `A ${budget}-${unitLabel} budget means condensing, which rewrites your words. Switch Script fidelity to “Polish for speech” or clear the budget.`);
    setStatus("genStatus", "busy", verbatim
      ? "Directing… your words stay exactly as written, Gemini only sets delivery."
      : "Directing… Gemini is rewriting your script for speech and splitting it into scenes.");
    $("btnGen").disabled = true;
    try {
      const direction = $("direction").value.trim();
      let gen;
      if (verbatim) {
        // Script text never passes through Gemini: 100% word-for-word guaranteed.
        const scenes = splitScript(script);
        const numbered = scenes.map((t, i) => `${i + 1}. ${t}`).join("\n\n");
        const d = await gemini(`SCENES (spoken text is fixed):\n\n${numbered}\n\nEXTRA DIRECTION FROM THE PRODUCER: ${direction || "none"}`, DIRECTOR_PROMPT, DIRECTOR_SCHEMA);
        gen = {
          title: d.title,
          scenes: scenes.map((t, i) => {
            const dir = (d.directions || [])[i] || {};
            return { input_text: t, emotion: dir.emotion || "Friendly", speed: dir.speed || 1, background_color: dir.background_color || DEFAULT_BG };
          })
        };
      } else {
        const sizeOf = g => unit === "chars"
          ? g.scenes.map(s => String(s.input_text)).join("\n\n").length
          : g.scenes.reduce((n, s) => n + String(s.input_text).split(/\s+/).filter(Boolean).length, 0);
        const unitSpec = unit === "chars" ? "characters, counting spaces" : "words";
        let userText = `RAW SCRIPT:\n"""\n${script}\n"""\n\nEXTRA DIRECTION FROM THE PRODUCER: ${direction || "none"}`;
        if (budget) userText += `\n\nHARD LIMIT: the combined spoken text of ALL scenes must total UNDER ${budget} ${unitSpec}. Keep only the core message, cut examples and asides first. Use fewer scenes if needed${unit === "chars" && budget <= 400 ? " — a budget this small usually means ONE short scene" : ""}.`;
        gen = await gemini(userText, SYSTEM_PROMPT, RESPONSE_SCHEMA);
        if (budget && sizeOf(gen) > budget) {   // one corrective pass if Gemini overshoots
          setStatus("genStatus", "busy", `Draft is ${sizeOf(gen)} ${unit}, over the ${budget} budget — condensing…`);
          gen = await gemini(userText + `\n\nYOUR PREVIOUS DRAFT WAS ${sizeOf(gen)} ${unitSpec.toUpperCase()} — TOO LONG. Rewrite tighter, strictly under ${budget} ${unitSpec} in total.`, SYSTEM_PROMPT, RESPONSE_SCHEMA);
        }
      }
      const [w, h] = $("dimSel").value.split("x").map(Number);
      const bgRaw = $("bgOverride").value.trim();
      const built = buildPayload(gen, {
        character: cast,
        voiceId: voiceId,
        avatarStyle: $("styleSel").value,
        width: w, height: h,
        caption: $("captionChk").checked,
        bgOverride: HEX.test(bgRaw) ? bgRaw : "",
        emotionOK: voiceId === PLACEHOLDER_VOICE ? true : voiceEmotionOK(selectedVoice())
      });
      const { payload, report, errors } = validateAndFix(built, currentCtx());
      const texts = payload.video_inputs.map(vi => vi.voice.input_text);
      const totalWords = texts.join(" ").split(/\s+/).filter(Boolean).length;
      const totalChars = texts.join("\n\n").length;
      const used = unit === "chars" ? totalChars : totalWords;
      const overBudget = budget && used > budget;
      report.unshift({ level: overBudget ? "err" : "ok", msg: `total spoken: ${totalWords} words · ${totalChars} chars${budget ? ` / budget ${budget} ${unit}` : ""}` });
      renderReport(report);
      $("jsonBox").value = JSON.stringify(payload, null, 2);
      if (bgRaw && !HEX.test(bgRaw)) setStatus("genStatus", "err", `Background override “${bgRaw}” isn't a 6-digit hex color, used Gemini's palette instead.`);
      else if (errors) setStatus("genStatus", "err", "Prompt generated with errors, see the checklist.");
      else if (overBudget) setStatus("genStatus", "err", `Still ${used} ${unit} after a condensing pass (budget ${budget}). Trim a sentence in the JSON, or press Generate again for a fresh attempt.`);
      else setStatus("genStatus", "ok", voiceId === PLACEHOLDER_VOICE
        ? "Prompt ready and validated. Copy or download it — the two placeholder IDs only matter if you render on HeyGen."
        : "Prompt ready and validated. Review it, then render.");
    } catch (e) {
      setStatus("genStatus", "err", e.message);
    } finally { $("btnGen").disabled = false; }
  }

  // ----- render on HeyGen -----
  async function renderVideo() {
    if (!$("hgKey").value.trim()) return setStatus("renderStatus", "err", "Add your HeyGen API key in Setup.");
    let payload;
    try { payload = JSON.parse($("jsonBox").value); }
    catch (e) { return setStatus("renderStatus", "err", "The JSON prompt isn't valid JSON: " + e.message); }
    if ($("jsonBox").value.includes(PLACEHOLDER_AVATAR) || $("jsonBox").value.includes(PLACEHOLDER_VOICE))
      return setStatus("renderStatus", "err", "This prompt still has placeholder IDs. Rendering needs a HeyGen key: load the casting list, pick a real avatar and voice, then generate again.");

    const { payload: fixed, report, errors } = validateAndFix(payload, currentCtx());
    renderReport(report);
    $("jsonBox").value = JSON.stringify(fixed, null, 2);
    if (errors) return setStatus("renderStatus", "err", "Fix the items marked ✕ in the checklist before rendering.");

    $("btnRender").disabled = true;
    $("player").style.display = "none"; $("videoLink").style.display = "none";
    setStatus("renderStatus", "busy", "Submitting to HeyGen…");
    try {
      const data = await heygen("/v2/video/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(fixed)
      });
      pollVideo(data.video_id);
    } catch (e) {
      setStatus("renderStatus", "err", e.message);
      $("btnRender").disabled = false;
    }
  }

  function stopPolling() {
    clearInterval(pollTimer); clearInterval(tcTimer);
    pollTimer = tcTimer = null;
    $("btnRender").disabled = false;
  }

  function pollVideo(videoId) {
    t0 = Date.now();
    const tc = () => {
      const s = Math.floor((Date.now() - t0) / 1000);
      return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
    };
    tcTimer = setInterval(() => {
      const el = $("renderStatus").querySelector(".tc");
      if (el) el.textContent = tc();
    }, 1000);
    const step = async () => {
      try {
        const d = await heygen("/v1/video_status.get?video_id=" + encodeURIComponent(videoId));
        const st = d.status;
        if (st === "completed") {
          stopPolling();
          setStatus("renderStatus", "ok", `Video ready in ${tc()}. The link below expires in 7 days, download the MP4.`);
          $("player").src = d.video_url; $("player").style.display = "block";
          $("videoLink").href = d.video_url; $("videoLink").style.display = "inline-flex";
        } else if (st === "failed") {
          stopPolling();
          const er = d.error || {};
          setStatus("renderStatus", "err", `HeyGen render failed: ${er.message || er.detail || JSON.stringify(er)}`);
        } else {
          const label = st === "processing" ? "Rendering" : "Queued";
          $("renderStatus").className = "status busy";
          $("renderStatus").innerHTML = `<span class="dot pulse"></span>${label} on HeyGen · REC <span class="tc">${tc()}</span> · video_id ${escapeHtml(videoId)}`;
        }
      } catch (e) {
        stopPolling();
        setStatus("renderStatus", "err", e.message);
      }
    };
    step();
    pollTimer = setInterval(step, 5000);
  }

  // ----- quality control -----
  const QC_PROMPT = `You are the Head of Quality at a professional video-content agency. You run the final QC gate before scripts go to production, and your name is on every approval. Audit the submitted script against the agency rubric.

SCORING — score every rubric parameter 0-100:
- 90-100 broadcast-ready, 75-89 minor polish needed, 60-74 needs a revision pass, below 60 fails that parameter.
- Score strictly. A parameter with an unresolved factual or compliance problem cannot score above 60.

ISSUES — for every real problem found, report:
- severity "critical": blocks release — factual errors, legal or compliance risk, offensive or discriminatory content, misleading claims.
- severity "major": must fix before the client sees it — confusing passages, weak or missing hook, tone breaks, grammar a client would notice, missing CTA.
- severity "minor": polish — wording, rhythm, small redundancies.
Quote the exact excerpt from the script for each issue (shorten with … if long) and give a concrete fix — rewrite the line where possible instead of describing the problem.
A parameter that is genuinely clean gets an empty issues array. Do NOT invent problems to look thorough.

Report every parameter in the rubric exactly once, using its exact id. Also write a 2-3 sentence executive summary a producer can read in ten seconds, and list the 3 highest-impact fixes overall. Output only JSON matching the response schema.`;

  const QC_SCHEMA = {
    type: "OBJECT",
    properties: {
      summary: { type: "STRING", description: "2-3 sentence executive summary of overall script quality" },
      parameters: {
        type: "ARRAY",
        items: {
          type: "OBJECT",
          properties: {
            id: { type: "STRING", description: "Exact rubric parameter id" },
            score: { type: "NUMBER", description: "0-100" },
            note: { type: "STRING", description: "One-line assessment of this parameter" },
            issues: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  severity: { type: "STRING", description: "critical, major, or minor" },
                  excerpt: { type: "STRING", description: "Exact short quote from the script" },
                  issue: { type: "STRING", description: "What is wrong" },
                  fix: { type: "STRING", description: "Concrete rewrite or action" }
                },
                required: ["severity", "issue", "fix"]
              }
            }
          },
          required: ["id", "score", "note", "issues"]
        }
      },
      top_fixes: { type: "ARRAY", items: { type: "STRING" }, description: "The 3 highest-impact fixes across the whole script" }
    },
    required: ["summary", "parameters", "top_fixes"]
  };

  let lastQC = null;

  function qcSourceText() {
    if ($("qcSource").value === "json") {
      try {
        const p = JSON.parse($("jsonBox").value);
        return (p.video_inputs || []).map(vi => (vi.voice || {}).input_text || "").join("\n\n").trim();
      } catch (e) { return ""; }
    }
    return $("script").value.trim();
  }

  // Clamp scores, whitelist severities, fill in any parameter Gemini skipped, compute the gate.
  function normalizeQC(res) {
    const byId = new Map((res.parameters || []).map(p => [p && p.id, p]));
    const params = QC_PARAMS.map(p => {
      const r = byId.get(p.id) || {};
      return {
        id: p.id, name: p.name, weight: p.weight,
        score: Math.round(clamp(r.score, 0, 100, 0)),
        note: String(r.note || ""),
        issues: (r.issues || []).map(i => ({
          severity: ["critical", "major", "minor"].includes(i.severity) ? i.severity : "minor",
          excerpt: String(i.excerpt || ""), issue: String(i.issue || ""), fix: String(i.fix || "")
        }))
      };
    });
    const issues = params.flatMap(p => p.issues);
    const count = s => issues.filter(i => i.severity === s).length;
    const overall = qcOverall(params);
    return {
      summary: String(res.summary || ""), params, overall,
      topFixes: (res.top_fixes || []).map(String).filter(Boolean),
      verdict: qcVerdict(overall, issues),
      counts: { critical: count("critical"), major: count("major"), minor: count("minor") },
      meta: { type: $("qcType").value, audience: $("qcAudience").value.trim(), source: $("qcSource").value }
    };
  }

  function renderQC(q) {
    $("qcScore").innerHTML = `${q.overall}<small>/100</small>`;
    const badge = $("qcVerdictBadge");
    badge.className = "verdict " + q.verdict.cls;
    badge.textContent = q.verdict.label;
    $("qcSummary").textContent = q.summary;
    const barColor = s => s >= 85 ? "var(--ok)" : s >= 70 ? "var(--fixc)" : "var(--tally)";
    $("qcParams").innerHTML = q.params.map(p => `
      <div class="qc-param">
        <div class="qc-row">
          <b>${escapeHtml(p.name)} · ${p.weight}%</b>
          <div class="qc-bar"><i style="width:${p.score}%;background:${barColor(p.score)}"></i></div>
          <span class="n">${p.score}</span>
        </div>
        ${p.note ? `<div class="qc-note">${escapeHtml(p.note)}</div>` : ""}
        ${p.issues.map(i => `
          <div class="qc-issue"><span class="sev ${i.severity}">${i.severity}</span>
            <div>${i.excerpt ? `<q>${escapeHtml(i.excerpt)}</q><br>` : ""}${escapeHtml(i.issue)}${i.fix ? `<br><span class="fx">fix: ${escapeHtml(i.fix)}</span>` : ""}</div>
          </div>`).join("")}
      </div>`).join("");
    $("qcTop").innerHTML = q.topFixes.length
      ? `<div class="eyebrow">Fix these first</div>` + q.topFixes.map((f, i) => `<div class="rep fix"><span>${i + 1}.</span>${escapeHtml(f)}</div>`).join("")
      : "";
    $("qcResults").style.display = "block";
    $("btnQCReport").style.display = "inline-flex";
    $("btnQCPdf").style.display = "inline-flex";
  }

  // Plain-text report for pasting into email / Slack / the client ticket.
  function qcReportText(q) {
    const L = [
      `SCRIPT QC REPORT — ${new Date().toISOString().slice(0, 10)}`,
      `Source: ${q.meta.source === "json" ? "generated prompt (spoken text)" : "raw script"} · Content type: ${q.meta.type}${q.meta.audience ? ` · Audience: ${q.meta.audience}` : ""}`,
      `Overall: ${q.overall}/100 — ${q.verdict.label.toUpperCase()}`,
      `Issues: ${q.counts.critical} critical · ${q.counts.major} major · ${q.counts.minor} minor`,
      "", q.summary, ""
    ];
    q.params.forEach(p => {
      L.push(`${p.name.toUpperCase()} — ${p.score}/100 (weight ${p.weight}%)`);
      if (p.note) L.push(`  ${p.note}`);
      p.issues.forEach(i => {
        L.push(`  [${i.severity.toUpperCase()}] ${i.issue}`);
        if (i.excerpt) L.push(`    excerpt: "${i.excerpt}"`);
        if (i.fix) L.push(`    fix: ${i.fix}`);
      });
      L.push("");
    });
    if (q.topFixes.length) { L.push("FIX THESE FIRST:"); q.topFixes.forEach((f, i) => L.push(`  ${i + 1}. ${f}`)); }
    return L.join("\n");
  }

  // Self-contained printable report: the browser's print dialog does the PDF (no libraries).
  function qcReportHtml(q) {
    const date = new Date().toISOString().slice(0, 10);
    const vColor = { pass: "#256B45", revise: "#9A5B00", fail: "#E0392E" }[q.verdict.cls];
    const sevColor = { critical: "#E0392E", major: "#9A5B00", minor: "#5C615E" };
    const barColor = s => s >= 85 ? "#256B45" : s >= 70 ? "#9A5B00" : "#E0392E";
    const params = q.params.map(p => `
      <div class="param">
        <div class="prow"><b>${escapeHtml(p.name)} · ${p.weight}%</b>
          <span class="bar"><i style="width:${p.score}%;background:${barColor(p.score)}"></i></span>
          <span class="n">${p.score}</span></div>
        ${p.note ? `<p class="note">${escapeHtml(p.note)}</p>` : ""}
        ${p.issues.map(i => `<div class="issue"><span class="sev" style="color:${sevColor[i.severity]};border-color:${sevColor[i.severity]}">${i.severity}</span>
          <div>${i.excerpt ? `<em>&ldquo;${escapeHtml(i.excerpt)}&rdquo;</em><br>` : ""}${escapeHtml(i.issue)}${i.fix ? `<br><span class="fx">fix: ${escapeHtml(i.fix)}</span>` : ""}</div></div>`).join("")}
      </div>`).join("");
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Script QC Report ${date}</title><style>
      @page{margin:16mm}
      *{box-sizing:border-box;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      body{font:12px/1.55 "Segoe UI",system-ui,sans-serif;color:#16181A;padding:24px;max-width:760px;margin:0 auto}
      .mono{font-family:Consolas,ui-monospace,monospace}
      header{display:flex;justify-content:space-between;align-items:baseline;border-bottom:3px solid #16181A;padding-bottom:10px;margin-bottom:14px}
      h1{font-size:19px;letter-spacing:-.01em;text-transform:uppercase}
      h1 span{color:#E0392E}
      .meta{font-size:10.5px;color:#5C615E}
      .headline{display:flex;align-items:center;gap:16px;background:#F6F6F4;border:1px solid #D6D8D3;border-radius:8px;padding:12px 16px;margin-bottom:14px}
      .score{font-size:34px;font-weight:800;letter-spacing:-.03em}
      .score small{font-size:12px;font-weight:600;color:#5C615E}
      .verdict{font-size:10px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;padding:5px 11px;border-radius:999px;border:1.5px solid ${vColor};color:${vColor};flex:none}
      .summary{flex:1;font-size:11.5px;color:#43474A}
      .param{border-bottom:1px solid #E3E4E0;padding:9px 0;break-inside:avoid}
      .prow{display:flex;align-items:center;gap:10px}
      .prow b{font-size:10px;letter-spacing:.06em;text-transform:uppercase;flex:0 0 200px}
      .bar{flex:1;height:6px;background:#E3E4E0;border-radius:3px;overflow:hidden;display:block}
      .bar i{display:block;height:100%;border-radius:3px}
      .n{font-weight:700;flex:0 0 3ch;text-align:right}
      .note{font-size:10.5px;color:#5C615E;margin:4px 0 0 210px}
      .issue{display:flex;gap:9px;font-size:10.5px;margin:6px 0 0 210px;break-inside:avoid}
      .issue em{color:#5C615E}
      .sev{font-size:8px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;padding:1px 7px;border-radius:999px;border:1px solid;flex:none;align-self:flex-start;margin-top:2px}
      .fx{color:#256B45}
      h2{font-size:10px;letter-spacing:.14em;text-transform:uppercase;color:#5C615E;margin:16px 0 6px}
      ol{padding-left:18px;font-size:11.5px}
      footer{margin-top:20px;padding-top:8px;border-top:1px solid #D6D8D3;font-size:9.5px;color:#5C615E}
    </style></head><body onload="setTimeout(print,200)">
      <header><h1>Prompt<span>·</span>Desk — Script QC Report</h1><div class="meta mono">${date}</div></header>
      <div class="meta mono" style="margin-bottom:12px">Source: ${q.meta.source === "json" ? "generated prompt (spoken text)" : "raw script"} &nbsp;·&nbsp; Content type: ${escapeHtml(q.meta.type)}${q.meta.audience ? ` &nbsp;·&nbsp; Audience: ${escapeHtml(q.meta.audience)}` : ""} &nbsp;·&nbsp; Issues: ${q.counts.critical} critical / ${q.counts.major} major / ${q.counts.minor} minor</div>
      <div class="headline"><div class="score">${q.overall}<small>/100</small></div><span class="verdict">${escapeHtml(q.verdict.label)}</span><p class="summary">${escapeHtml(q.summary)}</p></div>
      ${params}
      ${q.topFixes.length ? `<h2>Fix these first</h2><ol>${q.topFixes.map(f => `<li>${escapeHtml(f)}</li>`).join("")}</ol>` : ""}
      <footer>Generated by Prompt·Desk quality control · 10-parameter agency rubric, weighted scoring · verdict gate: any critical issue rejects regardless of score</footer>
    </body></html>`;
  }

  async function runQC() {
    const text = qcSourceText();
    if (!text) return setStatus("qcStatus", "err", $("qcSource").value === "json"
      ? "No generated prompt to check — generate one in Scene 03 first, or switch the source to Raw script."
      : "Paste a script in Scene 01 first.");
    if (!$("gemKey").value.trim()) return setStatus("qcStatus", "err", "Add your Gemini API key in Setup.");
    $("btnQC").disabled = true;
    $("qcResults").style.display = "none";
    $("btnQCReport").style.display = "none";
    $("btnQCPdf").style.display = "none";
    setStatus("qcStatus", "busy", "QC in progress — auditing against the 10-point agency rubric…");
    try {
      const rubric = QC_PARAMS.map(p => `- id "${p.id}" — ${p.name} (weight ${p.weight}%): ${p.desc}`).join("\n");
      const userText = `RUBRIC:\n${rubric}\n\nCONTEXT:\n- Content type: ${$("qcType").value}\n- Target audience: ${$("qcAudience").value.trim() || "general audience"}\n- Brand & style guidelines: ${$("qcGuide").value.trim() || "none provided"}\n- Delivery format: AI-avatar (HeyGen) text-to-speech video\n\nSCRIPT TO AUDIT:\n"""\n${text}\n"""`;
      lastQC = normalizeQC(await gemini(userText, QC_PROMPT, QC_SCHEMA, 0.2));
      renderQC(lastQC);
      const c = lastQC.counts;
      setStatus("qcStatus", lastQC.verdict.cls === "pass" ? "ok" : "err",
        `${lastQC.overall}/100 — ${lastQC.verdict.label}. ${c.critical} critical · ${c.major} major · ${c.minor} minor.`);
    } catch (e) {
      setStatus("qcStatus", "err", e.message);
    } finally { $("btnQC").disabled = false; }
  }

  // ----- wire up -----
  window.addEventListener("DOMContentLoaded", () => {
    loadState();
    document.querySelectorAll("input, select, textarea").forEach(el => el.addEventListener("input", saveState));

    const counts = () => {
      const t = $("script").value;
      const words = t.split(/\s+/).filter(Boolean).length;
      $("charCount").textContent = `${t.length} chars · ${words} words · ≈ ${Math.round(words / 2.5)}s spoken`;
    };
    $("script").addEventListener("input", counts); counts();

    $("btnSample").addEventListener("click", () => { $("script").value = SAMPLE_SCRIPT; counts(); saveState(); });
    $("btnLoadCast").addEventListener("click", loadCast);
    $("avFilter").addEventListener("input", () => fillAvatars($("avFilter").value));
    $("voFilter").addEventListener("input", () => fillVoices($("voFilter").value));
    $("avSel").addEventListener("change", showAvatarPreview);
    $("voSel").addEventListener("change", showVoicePreview);
    $("btnGen").addEventListener("click", generatePrompt);
    $("btnRender").addEventListener("click", renderVideo);
    $("btnQC").addEventListener("click", runQC);
    $("btnQCReport").addEventListener("click", async () => {
      if (!lastQC) return;
      await navigator.clipboard.writeText(qcReportText(lastQC));
      setStatus("qcStatus", "ok", "QC report copied — paste it into email, Slack, or the client ticket.");
    });
    $("btnQCPdf").addEventListener("click", () => {
      if (!lastQC) return;
      const w = window.open("", "_blank");
      if (!w) return setStatus("qcStatus", "err", "Pop-up blocked — allow pop-ups for this page to export the PDF.");
      w.document.write(qcReportHtml(lastQC));
      w.document.close();
      setStatus("qcStatus", "ok", "Report opened — in the print dialog choose “Save as PDF”.");
    });

    $("btnCopy").addEventListener("click", async () => {
      await navigator.clipboard.writeText($("jsonBox").value);
      setStatus("genStatus", "ok", "JSON copied to clipboard.");
    });
    // Plain-text export for HeyGen's web editor (script-to-video): one block per scene.
    $("btnScript").addEventListener("click", async () => {
      let p;
      try { p = JSON.parse($("jsonBox").value); }
      catch (e) { return setStatus("genStatus", "err", "Generate a prompt first — nothing to export."); }
      const txt = `TITLE: ${p.title}\n\n` + (p.video_inputs || []).map((vi, i) => {
        const v = vi.voice || {};
        const notes = [v.emotion, v.speed !== 1 && v.speed !== undefined ? `speed ${v.speed}` : "", (vi.background || {}).value].filter(Boolean).join(" · ");
        return `SCENE ${i + 1}${notes ? " — " + notes : ""}\n${v.input_text || ""}`;
      }).join("\n\n");
      await navigator.clipboard.writeText(txt);
      setStatus("genStatus", "ok", "Plain script copied — paste each scene into HeyGen's web editor.");
    });

    // Bare narration, no headers — for single-box flows like HeyGen script-to-video (210-word cap).
    $("btnTextOnly").addEventListener("click", async () => {
      let p;
      try { p = JSON.parse($("jsonBox").value); }
      catch (e) { return setStatus("genStatus", "err", "Generate a prompt first — nothing to export."); }
      const txt = (p.video_inputs || []).map(vi => (vi.voice || {}).input_text || "").join("\n\n");
      const words = txt.split(/\s+/).filter(Boolean).length;
      await navigator.clipboard.writeText(txt);
      setStatus("genStatus", "ok", `Spoken text copied — ${words} words · ${txt.length} characters, no scene headers.`);
    });

    $("btnDl").addEventListener("click", () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([$("jsonBox").value], { type: "application/json" }));
      a.download = "heygen-prompt.json";
      a.click();
      URL.revokeObjectURL(a.href);
    });

    if ($("hgKey").value.trim()) loadCast();      // restore casting list on revisit
    if (!$("gemKey").value && !$("hgKey").value) $("setup").open = true;
  });
}
