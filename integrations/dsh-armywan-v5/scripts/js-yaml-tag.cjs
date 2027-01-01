'use strict';
/**
 * Shared YAML helpers for the ArmyWan v5 preset bundle.
 *
 * DSH's cordis patch loader is plain YAML 1.2 plus one custom tag:
 *   `!!js <javascript expression>`  -> evaluated with `ctx` in scope
 * YAML.stringify has no built-in representation for that, so we use an
 * identify-only tag over a `{ __js: "<expr>" }` sentinel.  The loader's own
 * parser turns the tag into its internal js-expression node; our parser turns
 * it back into the same sentinel so a build -> parse round trip can be
 * asserted in tests.
 */
const YAML = require('yaml');

const jsTag = {
  tag: 'tag:yaml.org,2002:js',
  identify(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && typeof value.__js === 'string';
  },
  stringify(item) {
    // Always emit a double-quoted scalar: JavaScript expressions contain
    // commas, brackets and braces that YAML would otherwise read as flow
    // syntax. JSON.stringify gives a YAML double-quoted string for free.
    return JSON.stringify(item.value.__js);
  },
  resolve(str) {
    return { __js: str };
  },
};

function stringifyPatch(doc, headerLines = []) {
  const body = YAML.stringify(doc, { customTags: [jsTag], lineWidth: 0, indent: 2 });
  const header = headerLines.length ? headerLines.join('\n') + '\n' : '';
  return header + body.replace(/\s+$/, '') + '\n';
}

function parsePatch(text) {
  return YAML.parse(text, { customTags: [jsTag] });
}

module.exports = { jsTag, stringifyPatch, parsePatch };
