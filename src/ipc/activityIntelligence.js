/**
 * Incognide activity intelligence.
 *
 * Everything domain-specific about "what might the user do next in this app"
 * lives here: which events map to which actions, which panes can be focused,
 * which commands are real commands. npcpy's decision endpoints stay generic --
 * they receive a prompt and a list of choices and return a distribution.
 *
 * Kept out of the Electron process and out of npcpy so the model call is a plain
 * HTTP request and the domain rules are testable on their own.
 */

// Gestures name no destination: "click" cannot be accepted and performed.
// Gestures with no destination. `click` is handled separately because it can
// name one.
const GESTURE_TYPES = new Set(['keyboard_shortcut', 'scroll', 'mouse_move', 'focus']);
const NON_ACTIONABLE = new Set(['other', 'unknown', '', '__gesture__', '__context__']);

// Never present a suggestion the model has essentially ruled out.
const MIN_CONFIDENCE = 0.08;
// A dedup replacement must still be in the same league as the top pick.
const DEDUP_FLOOR_RATIO = 0.2;

const ANSI_ESCAPE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const CTRL_CHARS = /[\x00-\x08\x0b-\x1f\x7f]/g;
const SHELL_VERB = /^\s*(?:sudo\s+|time\s+|nohup\s+)?([A-Za-z0-9_./~-]+)/;
const SHELL_META = /[|&;<>$()`'"/.*=-]/;

// Builtins have no file on PATH but are still commands.
const SHELL_BUILTINS = new Set([
  'cd', 'echo', 'export', 'alias', 'source', 'exec', 'set', 'unset',
  'pwd', 'exit', 'history', 'type', 'which', 'jobs', 'bg', 'fg',
]);

// Resolving a token against PATH is a far better command test than guessing
// from word count: "still shitty" and "review most recent" read like commands
// but are prose, while "git" and "cargo" do not.
let pathCommands = null;
function commandExists(verb) {
  if (!verb) return false;
  if (SHELL_BUILTINS.has(verb)) return true;
  if (verb.includes('/') || verb.startsWith('.') || verb.startsWith('~')) return true;

  if (pathCommands === null) {
    pathCommands = new Set();
    try {
      const fs = require('fs');
      const pathMod = require('path');
      const dirs = (process.env.PATH || '').split(pathMod.delimiter).filter(Boolean);
      for (const dir of dirs) {
        let entries = [];
        try { entries = fs.readdirSync(dir); } catch { continue; }
        for (const entry of entries) pathCommands.add(entry);
      }
    } catch {
      pathCommands = new Set();
    }
  }
  return pathCommands.has(verb);
}

/** Reduce a raw keystroke stream to the text the user actually typed. */
function cleanKeystrokes(text) {
  if (!text) return '';
  let out = String(text).replace(ANSI_ESCAPE, '');
  out = out.replace(/\[[A-D]/g, '');
  out = out.replace(CTRL_CHARS, '');
  return out.split(/\s+/).filter(Boolean).join(' ');
}

/**
 * Reduce a recorded command line to the command it invokes.
 * Returns '' when the input is not shell-like -- terminal input frequently holds
 * prose, and replaying a sentence as "the next command" is not a suggestion.
 */
function commandVerb(cmd) {
  if (!cmd) return '';
  const line = String(cmd).trim();
  if (!line || line.length > 200) return '';

  const match = SHELL_VERB.exec(line);
  if (!match) return '';
  const verb = match[1];

  if (!/[A-Za-z0-9]/.test(verb)) return '';

  // A shell command resolves on PATH (or is a shell builtin). Input that does
  // not is an agent prompt, which is also a real action -- it just gets a
  // different label, so nothing is discarded.
  if (!commandExists(verb)) return '';

  const words = line.split(/\s+/).filter(Boolean);
  if (words.length >= 4 && !SHELL_META.test(line)) return '';

  return verb;
}

/** Map one activity event to the action label it represents. */
function labelForEvent(event) {
  const t = event.type || 'unknown';
  const data = event.data || {};
  const pane = data.paneType || data.pane || '';
  const url = data.url;
  const filePath = data.filePath;
  const cmd = data.command;
  const text = data.text;

  if ((t === 'pane_open' || t === 'pane_focus' || t === 'pane_close') && pane) {
    return `${t}:${pane}`;
  }
  if (t === 'website_visit' && url) {
    try { return `website_visit:${new URL(url).hostname}`; }
    catch { return 'website_visit:unknown'; }
  }
  if (t === 'file_open' && filePath) {
    return `file_open:${filePath}`;
  }
  // A submitted line is far more often an agent prompt than a shell command.
  // Either way it is *context* -- it says what the user is working on -- not an
  // action to recommend. Predicting it would just echo the user's own text back.
  // Only a real shell command is a repeatable action worth suggesting.
  if (t === 'terminal_command' && cmd) {
    const verb = commandVerb(cleanKeystrokes(cmd));
    return verb ? `terminal_command:${verb}` : '__context__';
  }
  if (t === 'keystroke_batch' || t === 'text_input') return '__context__';
  // A click is only useful as a prediction if it names *what* was clicked and
  // *where*. `click:git/stage-file` is actionable; a bare `click` is not.
  if (t === 'click') {
    const el = data.element || (data.label
      ? String(data.label).toLowerCase().replace(/\s+/g, '-').slice(0, 40)
      : '');
    if (!el) return '__gesture__';
    const where = pane || data.section || 'app';
    return `click:${where}/${el}`;
  }

  if (GESTURE_TYPES.has(t)) return '__gesture__';
  return t;
}

/**
 * The vocabulary of actions that can actually be taken right now.
 *
 * `openPanes` maps live pane ids to content type. A `pane_focus` label is only
 * offered when a pane of that type is open; opening a new one is `pane_open`.
 */
function buildCriteria(events, openPanes = null) {
  const openTypes = new Set(
    openPanes ? Object.values(openPanes).filter(Boolean).map(String) : []
  );

  const seen = new Set();
  for (const event of (events || []).slice(-50)) {
    const label = labelForEvent(event);
    if (NON_ACTIONABLE.has(label)) continue;

    if (openPanes !== null && label.includes(':')) {
      const idx = label.indexOf(':');
      const action = label.slice(0, idx);
      const paneType = label.slice(idx + 1);
      if (action === 'pane_focus' && !openTypes.has(paneType)) {
        if (paneType) seen.add(`pane_open:${paneType}`);
        continue;
      }
      if (action === 'pane_close' && !openTypes.has(paneType)) continue;
    }
    seen.add(label);
  }

  if (openPanes !== null) {
    for (const paneType of openTypes) {
      if (!NON_ACTIONABLE.has(paneType)) seen.add(`pane_focus:${paneType}`);
    }
  }

  const criteria = {};
  for (const label of Array.from(seen).sort()) {
    criteria[label] = label.replace(/_/g, ' ');
  }
  return criteria;
}

/** Human-readable description of what a suggestion would act on. */
function describeTarget(target) {
  if (!target) return '';
  if (target.text) {
    const snippet = String(target.text).split(/\s+/).filter(Boolean).join(' ');
    if (snippet) return `"${snippet.slice(0, 60)}"`;
  }
  for (const key of ['label', 'title', 'url', 'filePath', 'command']) {
    if (target[key]) return String(target[key]);
  }
  const pane = target.paneType || target.pane;
  const paneId = target.paneId;
  if (pane && paneId) return `${pane} pane (${paneId})`;
  if (pane) return `new ${pane} pane`;
  return '';
}

const TARGET_KEYS = [
  'paneId', 'paneType', 'pane', 'url', 'title', 'filePath',
  'label', 'section', 'command', 'npc', 'text',
];

function payloadFor(event) {
  const data = event.data || {};
  const out = {};
  for (const key of TARGET_KEYS) {
    if (data[key] !== undefined && data[key] !== null && data[key] !== '') {
      out[key] = data[key];
    }
  }
  if (out.text) {
    const cleaned = cleanKeystrokes(out.text);
    if (cleaned) out.text = cleaned; else delete out.text;
  }
  if (out.command) {
    const cleaned = cleanKeystrokes(out.command);
    if (cleaned) out.command = cleaned; else delete out.command;
  }
  out.eventType = event.type;
  out.at = event.timestamp;
  return out;
}

/** Resolve the concrete target a predicted label refers to. */
function targetForLabel(label, events, openPanes = null) {
  const idx = label.indexOf(':');
  const action = idx === -1 ? label : label.slice(0, idx);
  const wantedType = idx === -1 ? '' : label.slice(idx + 1);

  if (action === 'pane_focus' || action === 'pane_close') {
    if (openPanes !== null) {
      const live = Object.keys(openPanes).filter(
        (pid) => !wantedType || openPanes[pid] === wantedType
      );
      if (!live.length) return null;
      const chosen = live[live.length - 1];
      return { paneId: chosen, paneType: openPanes[chosen] || wantedType, eventType: action };
    }
    for (let i = events.length - 1; i >= 0; i--) {
      if (labelForEvent(events[i]) === label) return payloadFor(events[i]);
    }
    return null;
  }

  if (action === 'pane_open') {
    return { paneType: wantedType || '', eventType: 'pane_open' };
  }

  if (action === 'click') {
    // `click:<where>/<element>` -- resolve back to the element that was clicked.
    for (let i = events.length - 1; i >= 0; i--) {
      if (labelForEvent(events[i]) === label) return payloadFor(events[i]);
    }
    return null;
  }

  for (let i = events.length - 1; i >= 0; i--) {
    if (labelForEvent(events[i]) === label) return payloadFor(events[i]);
  }

  if (idx === -1) {
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].type === action) return payloadFor(events[i]);
    }
  }

  return null;
}

/** Render recent events as the state text handed to the decision model. */
function buildState(events) {
  const lines = (events || []).slice(-50).map((event) => {
    const data = event.data || {};
    const parts = [`type=${event.type || 'unknown'}`];
    if (data.paneType) parts.push(`pane=${data.paneType}`);
    if (data.url) parts.push(`url=${data.url}`);
    if (data.filePath) parts.push(`file=${data.filePath}`);
    if (data.command) parts.push(`command=${data.command}`);
    if (data.text) parts.push(`text=${JSON.stringify(String(data.text).slice(0, 60))}`);
    if (data.npc) parts.push(`npc=${data.npc}`);
    return `- ${parts.join(' ')}`;
  });
  return `Recent user activity:\n${lines.join('\n')}\n\nWhat is the user most likely to do next?`;
}

const INSTRUCTIONS =
  'Given the recent activity, what is the user most likely to do next? ' +
  'Pick one of the listed actions.';

/**
 * Pick the single candidate when there is nothing to decide.
 *
 * A decision model needs at least two choices; with one option the question is
 * malformed, so the caller skips the model entirely.
 */
function soleCandidate(events, openPanes, recentLabels) {
  const criteria = buildCriteria(events, openPanes);
  const labels = Object.keys(criteria);
  if (labels.length !== 1) return null;
  const label = labels[0];
  const blocked = new Set((recentLabels || []).filter((l) => !NON_ACTIONABLE.has(l)));
  if (blocked.has(label)) {
    return { error: 'Only recently suggested actions are likely next; waiting for new activity.' };
  }
  const target = targetForLabel(label, events, openPanes);
  if (openPanes !== null && !target) return null;
  return {
    predictedAction: label,
    confidence: 1,
    target: target || null,
    targetDescription: describeTarget(target),
    topK: [{
      action: label,
      probability: 1,
      target: target || null,
      targetDescription: describeTarget(target),
    }],
  };
}

/**
 * Turn a raw choice distribution into a ranked, actionable suggestion.
 *
 * Ranking is client-side because it depends on the live layout (which panes
 * exist) and on what was already shown (dedup), neither of which the model
 * knows about.
 */
function rankChoice(probabilities, events, openPanes, recentLabels, topK = 3) {
  const criteriaLabels = new Set(Object.keys(probabilities || {}));

  let ranked = Object.entries(probabilities || {})
    .filter(([label]) => !NON_ACTIONABLE.has(label))
    .map(([label, prob]) => [label, Number(prob)])
    .sort((a, b) => b[1] - a[1]);

  // A prediction is only offerable if it resolves to something actionable. When
  // the layout is known, a pane action with no open pane is dropped entirely.
  const keep = [];
  for (const [label, prob] of ranked) {
    if (!criteriaLabels.has(label)) continue;
    const target = targetForLabel(label, events, openPanes);
    if (openPanes !== null && !target) continue;
    keep.push([label, prob]);
  }

  if (!keep.length) {
    return { error: 'No actionable next step to suggest right now.' };
  }

  // Do not repeat a recently suggested action, but never at the cost of
  // promoting something the model barely considered.
  let candidates = keep;
  if (recentLabels && recentLabels.length) {
    const blocked = new Set(recentLabels.filter((l) => !NON_ACTIONABLE.has(l)));
    const best = keep[0][1];
    const floor = Math.max(MIN_CONFIDENCE, best * DEDUP_FLOOR_RATIO);
    const fresh = keep.filter(([label, prob]) => !blocked.has(label) && prob >= floor);
    if (!fresh.length) {
      return {
        error: 'Only recently suggested actions are likely next; waiting for new activity.',
      };
    }
    candidates = fresh;
  }

  const top = candidates.slice(0, topK);
  const topKOut = top.map(([label, prob]) => {
    const target = targetForLabel(label, events, openPanes);
    return {
      action: label,
      probability: prob,
      target: target || null,
      targetDescription: describeTarget(target),
    };
  });

  const predicted = top[0][0];
  return {
    predictedAction: predicted,
    confidence: top[0][1],
    target: topKOut[0].target,
    targetDescription: topKOut[0].targetDescription,
    topK: topKOut,
  };
}

module.exports = {
  GESTURE_TYPES,
  NON_ACTIONABLE,
  MIN_CONFIDENCE,
  DEDUP_FLOOR_RATIO,
  INSTRUCTIONS,
  cleanKeystrokes,
  commandVerb,
  labelForEvent,
  buildCriteria,
  describeTarget,
  targetForLabel,
  buildState,
  rankChoice,
  soleCandidate,
};
