#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const typesPath = path.join(repoRoot, 'lib/types.ts');
const kanbanRulesPath = path.join(repoRoot, 'lib/kanban-rules.ts');
const cloudSyncPath = path.join(repoRoot, 'lib/cloud-sync.ts');
const firestoreRulesPath = path.join(repoRoot, 'firestore.rules');

const typesSrc = fs.readFileSync(typesPath, 'utf8');
const kanbanRulesSrc = fs.existsSync(kanbanRulesPath)
  ? fs.readFileSync(kanbanRulesPath, 'utf8')
  : '';
const cloudSyncSrc = fs.existsSync(cloudSyncPath)
  ? fs.readFileSync(cloudSyncPath, 'utf8')
  : '';
const rulesSrc = fs.readFileSync(firestoreRulesPath, 'utf8');

/** Strip `//` line comments outside quoted string literals so URLs like `https://` stay intact. */
function stripLineComments(src) {
  let out = '';
  let quote = null;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) {
        out += src[i + 1];
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') {
        i += 1;
      }
      if (i < src.length) out += '\n';
      continue;
    }
    out += ch;
  }
  return out;
}

function parseNumberLiteral(raw) {
  return Number(raw.replaceAll('_', ''));
}

function parseTsNumberConst(src, name) {
  const match = src.match(
    new RegExp(`export\\s+const\\s+${name}\\s*=\\s*([0-9_]+(?:[eE][+-]?[0-9]+)?)\\s*;`)
  );
  return match ? parseNumberLiteral(match[1]) : null;
}

function extractQuotedStrings(block) {
  const values = [];
  const regex = /['"]([^'"]+)['"]/g;
  let m;
  while ((m = regex.exec(block)) !== null) {
    values.push(m[1]);
  }
  return values;
}

function parseTsStringArray(src, name) {
  const match = src.match(
    new RegExp(`export\\s+const\\s+${name}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*(?:as\\s+const)?;`)
  );
  return match ? extractQuotedStrings(match[1]) : null;
}

function parseTsEnumValues(src, name) {
  const match = src.match(new RegExp(`export\\s+enum\\s+${name}\\s*\\{([\\s\\S]*?)\\}`));
  return match ? extractQuotedStrings(match[1]) : null;
}

function parseLinkScrapeStatuses(src) {
  const linkMatch = src.match(/export\s+interface\s+LinkItem\s*\{([\s\S]*?)\n\}/);
  if (!linkMatch) return null;
  const fieldMatch = linkMatch[1].match(/scrape_status\s*:\s*([^;]+);/);
  return fieldMatch ? extractQuotedStrings(fieldMatch[1]) : null;
}

function extractRulesFunction(cleanSrc, fnName) {
  const startMatch = new RegExp(`function\\s+${fnName}\\s*\\([^)]*\\)\\s*\\{`).exec(cleanSrc);
  if (!startMatch) return null;
  let i = startMatch.index + startMatch[0].length;
  let depth = 1;
  let quote = null;
  while (i < cleanSrc.length && depth > 0) {
    const ch = cleanSrc[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
    } else {
      if (ch === "'" || ch === '"') quote = ch;
      else if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
    }
    i += 1;
  }
  if (depth !== 0) return null;
  return cleanSrc.slice(startMatch.index + startMatch[0].length, i - 1);
}

const NUM_RE = '([0-9_]+(?:[eE][+-]?[0-9]+)?)';

function extractFieldMax(fnBody, field, cleanRulesSrc) {
  if (!fnBody) return null;
  const patterns = [
    new RegExp(`data\\.${field}(?:\\.toUtf8\\(\\))?\\.size\\(\\)\\s*<=\\s*${NUM_RE}`),
    new RegExp(
      `(?:isOptional\\w*String\\w*|isRequired\\w*String\\w*|is\\w*String\\w*)\\s*\\(\\s*data\\s*,\\s*['"]${field}['"]\\s*,\\s*(?:${NUM_RE}\\s*,\\s*)?${NUM_RE}\\s*\\)`
    ),
    new RegExp(`(?:utf8Size|byteSize|stringBytes)\\s*\\(\\s*data\\.${field}\\s*\\)\\s*<=\\s*${NUM_RE}`),
    new RegExp(
      `(?:is\\w*String\\w*|hasMax\\w*)\\s*\\(\\s*data\\.${field}\\s*,\\s*(?:${NUM_RE}\\s*,\\s*)?${NUM_RE}\\s*\\)`
    ),
  ];
  for (const pattern of patterns) {
    const match = fnBody.match(pattern);
    if (match) {
      const value = match[match.length - 1];
      if (value) return parseNumberLiteral(value);
    }
  }
  // Fallback: field validated by a dedicated helper call such as isValidTags(data.tags)
  const helperCall = fnBody.match(new RegExp(`(\\w+)\\s*\\(\\s*data\\.${field}\\s*\\)`));
  if (helperCall && cleanRulesSrc) {
    const helperBody = extractRulesFunction(cleanRulesSrc, helperCall[1]);
    if (helperBody) {
      const helperMatch = helperBody.match(
        new RegExp(`\\w+(?:\\.toUtf8\\(\\))?\\.size\\(\\)\\s*<=\\s*${NUM_RE}`)
      );
      if (helperMatch) return parseNumberLiteral(helperMatch[1]);
    }
  }
  return null;
}

function extractHttpUrlMax(fnBody) {
  if (!fnBody) return null;
  const match =
    fnBody.match(new RegExp(`value(?:\\.toUtf8\\(\\))?\\.size\\(\\)\\s*<=\\s*${NUM_RE}`)) ||
    fnBody.match(new RegExp(`(?:utf8Size|byteSize)\\s*\\(\\s*value\\s*\\)\\s*<=\\s*${NUM_RE}`));
  return match ? parseNumberLiteral(match[1]) : null;
}

function extractFieldInList(fnBody, field) {
  if (!fnBody) return null;
  const match = fnBody.match(new RegExp(`data\\.${field}\\s+in\\s+\\[([\\s\\S]*?)\\]`));
  return match ? extractQuotedStrings(match[1]) : null;
}

function extractOrderIndexMax(fnBody) {
  if (!fnBody) return null;
  const match = fnBody.match(new RegExp(`data\\.order_index\\s*<=\\s*${NUM_RE}`));
  return match ? parseNumberLiteral(match[1]) : null;
}

const checks = [];
function record(ok, label, detail) {
  checks.push({ ok, label, detail });
}

function checkNumberParity(label, tsValue, rulesValue) {
  if (tsValue === null || rulesValue === null) {
    record(false, label, `missing value (ts=${tsValue}, firestore.rules=${rulesValue})`);
    return;
  }
  record(
    tsValue === rulesValue,
    label,
    tsValue === rulesValue
      ? `${tsValue}`
      : `ts=${tsValue} vs firestore.rules=${rulesValue}`
  );
}

function checkSetParity(label, tsList, rulesList) {
  if (!tsList || !rulesList) {
    record(
      false,
      label,
      `missing list (ts=${tsList?.length ?? 'null'}, firestore.rules=${rulesList?.length ?? 'null'})`
    );
    return;
  }
  const tsSet = new Set(tsList);
  const rulesSet = new Set(rulesList);
  const missingInRules = [...tsSet].filter((v) => !rulesSet.has(v));
  const extraInRules = [...rulesSet].filter((v) => !tsSet.has(v));
  const ok =
    missingInRules.length === 0 &&
    extraInRules.length === 0 &&
    tsList.length === rulesList.length;
  record(
    ok,
    label,
    ok
      ? `${tsList.length} entries match`
      : `missingInRules=[${missingInRules.join(', ')}] extraInRules=[${extraInRules.join(', ')}]`
  );
}

const cleanRules = stripLineComments(rulesSrc);

// 1. Default-deny catch-all (shared Firebase project with Fridge-Keeper)
const hasDefaultDeny =
  /match\s+\/\{document=\*\*\}\s*\{[\s\S]*?allow\s+read\s*,\s*write\s*:\s*if\s+false\s*;[\s\S]*?\}/.test(
    cleanRules
  );
record(
  hasDefaultDeny,
  'default-deny catch-all',
  hasDefaultDeny ? 'match /{document=**} denies all' : 'MISSING default-deny catch-all rule!'
);

// 2. Extract Firestore validation functions
const isHttpUrlBody = extractRulesFunction(cleanRules, 'isHttpUrl');
const profileBody = extractRulesFunction(cleanRules, 'isValidUserProfile');
const folderBody = extractRulesFunction(cleanRules, 'isValidFolder');
const linkBody = extractRulesFunction(cleanRules, 'isValidLink');

// 3. Field length / count caps
const maxUrl = parseTsNumberConst(typesSrc, 'MAX_LINK_URL_LENGTH');
const maxDomain = parseTsNumberConst(typesSrc, 'MAX_LINK_DOMAIN_LENGTH');
const maxTitle = parseTsNumberConst(typesSrc, 'MAX_LINK_TITLE_LENGTH');
const maxDescription = parseTsNumberConst(typesSrc, 'MAX_LINK_DESCRIPTION_LENGTH');
const maxChannel = parseTsNumberConst(typesSrc, 'MAX_CHANNEL_NAME_LENGTH');
const maxDuration = parseTsNumberConst(typesSrc, 'MAX_VIDEO_DURATION_LENGTH');
const maxTags = parseTsNumberConst(typesSrc, 'MAX_LINK_TAGS');
const maxDisplayName = parseTsNumberConst(typesSrc, 'MAX_DISPLAY_NAME_LENGTH');
const maxFolderName =
  parseTsNumberConst(typesSrc, 'MAX_FOLDER_NAME_BYTES') ??
  parseTsNumberConst(typesSrc, 'MAX_FOLDER_NAME_LENGTH') ??
  parseTsNumberConst(kanbanRulesSrc, 'MAX_FOLDER_NAME_BYTES');

checkNumberParity(
  'MAX_DISPLAY_NAME_LENGTH ↔ profile.displayName',
  maxDisplayName,
  extractFieldMax(profileBody, 'displayName', cleanRules)
);
checkNumberParity(
  'MAX_FOLDER_NAME_BYTES ↔ folder.name',
  maxFolderName,
  extractFieldMax(folderBody, 'name', cleanRules)
);
checkNumberParity('MAX_LINK_URL_LENGTH ↔ isHttpUrl', maxUrl, extractHttpUrlMax(isHttpUrlBody));
checkNumberParity(
  'MAX_LINK_URL_LENGTH ↔ link.url',
  maxUrl,
  extractFieldMax(linkBody, 'url', cleanRules)
);
checkNumberParity(
  'MAX_LINK_URL_LENGTH ↔ link.favicon',
  maxUrl,
  extractFieldMax(linkBody, 'favicon', cleanRules)
);
checkNumberParity(
  'MAX_LINK_DOMAIN_LENGTH ↔ link.domain',
  maxDomain,
  extractFieldMax(linkBody, 'domain', cleanRules)
);
checkNumberParity(
  'MAX_LINK_TITLE_LENGTH ↔ link.title',
  maxTitle,
  extractFieldMax(linkBody, 'title', cleanRules)
);
checkNumberParity(
  'MAX_LINK_DESCRIPTION_LENGTH ↔ link.description',
  maxDescription,
  extractFieldMax(linkBody, 'description', cleanRules)
);
checkNumberParity(
  'MAX_CHANNEL_NAME_LENGTH ↔ link.channel_name',
  maxChannel,
  extractFieldMax(linkBody, 'channel_name', cleanRules)
);
checkNumberParity(
  'MAX_VIDEO_DURATION_LENGTH ↔ link.video_duration',
  maxDuration,
  extractFieldMax(linkBody, 'video_duration', cleanRules)
);
checkNumberParity(
  'MAX_LINK_TAGS ↔ link.tags',
  maxTags,
  extractFieldMax(linkBody, 'tags', cleanRules)
);

// 4. Enum & color sets
checkSetParity(
  'TAB_GROUP_COLORS ↔ folder.color',
  parseTsStringArray(typesSrc, 'TAB_GROUP_COLORS'),
  extractFieldInList(folderBody, 'color')
);
checkSetParity(
  'LinkStatus ↔ link.status',
  parseTsEnumValues(typesSrc, 'LinkStatus'),
  extractFieldInList(linkBody, 'status')
);
checkSetParity(
  'scrape_status ↔ link.scrape_status',
  parseLinkScrapeStatuses(typesSrc),
  extractFieldInList(linkBody, 'scrape_status')
);

// 5. order_index upper bound parity
const folderOrderMax = extractOrderIndexMax(folderBody);
const linkOrderMax = extractOrderIndexMax(linkBody);
const tsOrderMax =
  parseTsNumberConst(typesSrc, 'MAX_ORDER_INDEX') ??
  parseTsNumberConst(cloudSyncSrc, 'MAX_ORDER_INDEX');

if (tsOrderMax !== null) {
  checkNumberParity('MAX_ORDER_INDEX ↔ folder.order_index', tsOrderMax, folderOrderMax);
  checkNumberParity('MAX_ORDER_INDEX ↔ link.order_index', tsOrderMax, linkOrderMax);
} else {
  checkNumberParity('folder.order_index ↔ link.order_index', folderOrderMax, linkOrderMax);
}

// 6. Output summary
let failures = 0;
for (const c of checks) {
  const tag = c.ok ? '[OK]' : '[FAIL]';
  console.log(`${tag} ${c.label}: ${c.detail}`);
  if (!c.ok) failures += 1;
}

if (failures > 0) {
  console.error(`\nSchema parity check failed (${failures} mismatch${failures === 1 ? '' : 'es'}).`);
  process.exit(1);
}

console.log(`\nSchema parity check passed (${checks.length} checks).`);
