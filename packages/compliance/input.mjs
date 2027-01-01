// RQ-307 — strict, deterministic input normalisation for the preflight.

import { ComplianceInputError } from './errors.mjs';

export const STATE_KEYS = ['ai_generated', 'ai_label_declared', 'commercial', 'ad_label_present'];

const CONTENT_KEYS = ['title', 'script', 'subtitles', 'cover_copy', 'caption'];
const REQUIRED_CONTENT = ['title', 'script', 'subtitles', 'cover_copy'];
const TOP_KEYS = ['platform', 'content', 'state'];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Validate and normalise a preflight input.
 *
 * Input shape:
 *   { platform, content: { title, script: string[], subtitles: string[], cover_copy, caption? },
 *     state?: { ai_generated?, ai_label_declared?, commercial?, ad_label_present? } }
 *
 * The returned object is a fresh deep copy with every state flag defaulted to false.
 * Unknown keys are rejected so a typo cannot silently disable a check.
 */
export function normalizeInput(raw, policy) {
  const issues = [];
  const bad = (path, message) => issues.push({ path, message });

  if (!isPlainObject(raw)) {
    throw new ComplianceInputError('合规预检输入必须是对象', [{ path: '/', message: 'input must be an object' }]);
  }
  for (const key of Object.keys(raw)) {
    if (!TOP_KEYS.includes(key)) bad(`/${key}`, `unknown top-level key "${key}"`);
  }

  let platform = raw.platform;
  if (typeof platform !== 'string' || platform.length === 0) {
    bad('/platform', 'platform must be a non-empty string');
    platform = '';
  } else if (!policy || !Object.hasOwn(policy.platforms ?? {}, platform)) {
    bad('/platform', `unsupported platform "${platform}" (supported: ${Object.keys(policy?.platforms ?? {}).join(', ')})`);
  }

  const content = raw.content;
  const normalizedContent = { title: '', script: [], subtitles: [], cover_copy: '', caption: '' };
  if (!isPlainObject(content)) {
    bad('/content', 'content must be an object');
  } else {
    for (const key of Object.keys(content)) {
      if (!CONTENT_KEYS.includes(key)) bad(`/content/${key}`, `unknown content key "${key}"`);
    }
    for (const key of REQUIRED_CONTENT) {
      if (!Object.hasOwn(content, key)) bad(`/content/${key}`, `missing required content field "${key}"`);
    }

    for (const key of ['title', 'cover_copy']) {
      const value = content[key];
      if (typeof value !== 'string') {
        bad(`/content/${key}`, `${key} must be a string`);
      } else if (value.trim().length === 0) {
        bad(`/content/${key}`, `${key} must not be blank`);
      } else {
        normalizedContent[key] = value;
      }
    }

    for (const key of ['script', 'subtitles']) {
      const value = content[key];
      if (!Array.isArray(value)) {
        bad(`/content/${key}`, `${key} must be an array of non-empty strings`);
        continue;
      }
      if (value.length === 0) {
        bad(`/content/${key}`, `${key} must contain at least one line`);
        continue;
      }
      value.forEach((line, index) => {
        if (typeof line !== 'string' || line.trim().length === 0) {
          bad(`/content/${key}/${index}`, `${key}[${index}] must be a non-empty string`);
        } else {
          normalizedContent[key].push(line);
        }
      });
    }

    if (Object.hasOwn(content, 'caption')) {
      if (typeof content.caption !== 'string') {
        bad('/content/caption', 'caption must be a string when provided');
      } else {
        normalizedContent.caption = content.caption;
      }
    }
  }

  const state = { ai_generated: false, ai_label_declared: false, commercial: false, ad_label_present: false };
  if (raw.state !== undefined) {
    if (!isPlainObject(raw.state)) {
      bad('/state', 'state must be an object when provided');
    } else {
      for (const key of Object.keys(raw.state)) {
        if (!STATE_KEYS.includes(key)) {
          bad(`/state/${key}`, `unknown state key "${key}"`);
        } else if (typeof raw.state[key] !== 'boolean') {
          bad(`/state/${key}`, `state.${key} must be a boolean`);
        } else {
          state[key] = raw.state[key];
        }
      }
    }
  }

  if (issues.length > 0) {
    throw new ComplianceInputError(`合规预检输入不合法（${issues.length} 处）`, issues);
  }

  return { platform, content: normalizedContent, state };
}
