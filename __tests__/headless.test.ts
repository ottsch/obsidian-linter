import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import moment from 'moment';
import {lint, normalizeSettings} from '../src/headless';
import {rules} from '../src/rules';
import {DEFAULT_SETTINGS, LinterSettings} from '../src/settings-data';
import {RulesRunner} from '../src/rules-runner';
import {expandFlowFrontmatter, getYAMLText, loadYAML} from '../src/utils/yaml';

function settingsWithOnly(ruleAlias: string): LinterSettings {
  const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as LinterSettings;
  settings.ruleConfigs = {};

  for (const rule of rules) {
    settings.ruleConfigs[rule.alias] = {...rule.getDefaultOptions(), enabled: rule.alias === ruleAlias};
  }

  settings.logLevel = 'ERROR';
  return settings;
}

function settingsWithRules(enabledRules: Record<string, Record<string, unknown>>): LinterSettings {
  const settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS)) as LinterSettings;
  settings.ruleConfigs = {};

  for (const rule of rules) {
    settings.ruleConfigs[rule.settingsKey] = {
      ...rule.getDefaultOptions(),
      enabled: Object.hasOwn(enabledRules, rule.alias),
      ...(enabledRules[rule.alias] ?? {}),
    };
  }

  settings.logLevel = 'ERROR';
  return settings;
}

function lintFixture(text: string, settings: LinterSettings): string {
  return lint({
    text,
    path: 'headless/representative.md',
    name: 'representative',
    createdAt: '2026-09-21T10:00:00Z',
    modifiedAt: '2026-09-21T10:00:00Z',
    currentTime: '2026-09-21T10:00:00Z',
    locale: 'en',
    settings,
  });
}

test('lints through the registered rules without loading Obsidian', () => {
  const output = lint({
    text: '# Heading',
    path: 'notes/example.md',
    name: 'example',
    createdAt: '2026-09-21T10:00:00Z',
    modifiedAt: '2026-09-21T10:00:00Z',
    currentTime: '2026-09-21T10:00:00Z',
    locale: 'en',
    settings: settingsWithOnly('line-break-at-document-end'),
  });

  expect(output).toBe('# Heading\n');
});

test('normalizes a partial Obsidian policy before linting', () => {
  const settings = normalizeSettings({
    linterLocale: 'en',
    ruleConfigs: {'line-break-at-document-end': {enabled: true}},
  });

  expect(lintFixture('# Heading', settings)).toBe('# Heading\n');
});

test('keeps omitted rule option defaults', () => {
  const settings = normalizeSettings({
    linterLocale: 'en',
    ruleConfigs: {'dedupe-yaml-array-values': {enabled: true, 'ignore-keys': ''}},
  });

  expect(lintFixture('---\ntags: [one]\n---\n', settings)).toContain('tags: [one]');
});

test('matches the representative fixture and is idempotent', () => {
  const fixturePath = join(process.cwd(), 'test-vault/headless/representative.md');
  const expectedPath = join(process.cwd(), 'test-vault/headless/representative.linted.md');
  const settings = settingsWithRules({
    'yaml-key-sort': {
      enabled: true,
      'priority-keys-at-start-of-yaml': false,
      'yaml-sort-order-for-other-keys': 'Ascending Alphabetical',
    },
    'yaml-timestamp': {
      enabled: true,
      'date-created-key': 'created',
      'date-modified-key': 'modified',
      format: 'YYYY-MM-DD',
    },
    'heading-blank-lines': {enabled: true},
    'remove-trailing-punctuation-in-heading': {enabled: true},
    'space-after-list-markers': {enabled: true},
    'remove-multiple-spaces': {enabled: true},
    'remove-link-spacing': {enabled: true},
    'footnote-after-punctuation': {enabled: true},
    're-index-footnotes': {enabled: true},
    'empty-line-around-code-fences': {enabled: true},
    'empty-line-around-math-blocks': {enabled: true},
    'empty-line-around-tables': {enabled: true},
    'empty-line-around-blockquotes': {enabled: true},
    'consecutive-blank-lines': {enabled: true},
    'line-break-at-document-end': {enabled: true},
    'no-bare-urls': {enabled: true},
    'proper-ellipsis': {enabled: true},
    'convert-bullet-list-markers': {enabled: true},
  });
  const once = lintFixture(readFileSync(fixturePath, 'utf8'), settings);

  expect(once).toBe(readFileSync(expectedPath, 'utf8'));
  expect(lintFixture(once, settings)).toBe(once);
});

describe('flow-mapping frontmatter', () => {
  const settings = () => settingsWithRules({
    'yaml-timestamp': {enabled: true, 'date-created-key': 'created', 'date-modified-key': 'modified', 'format': 'YYYY-MM-DD'},
    'yaml-key-sort': {enabled: true, 'yaml-sort-order-for-other-keys': 'Ascending Alphabetical'},
  });
  const stamps = 'created: 2026-09-21\nmodified: 2026-09-21\n';

  test.each([
    ['an empty mapping', '{}', stamps],
    ['a populated mapping', '{tags: [x, "1:3"], alias: "a: b"}', `alias: "a: b"\n${stamps}tags: [x, "1:3"]\n`],
    ['a multi-line mapping', '{\n  tags: [x],\n  nested: {a: 1}\n}', `${stamps}nested: {a: 1}\ntags: [x]\n`],
  ])('is written as block YAML: %s', (_name, frontmatter, expected) => {
    const once = lintFixture(`---\n${frontmatter}\n---\n\n# A\n`, settings());

    expect(once).toBe(`---\n${expected}---\n\n# A\n`);
    expect(lintFixture(once, settings())).toBe(once);
  });

  test.each(['{{frontmatter}}', '{a: 1', '{}\ncreated: 2026-09-21', '{[a]: 1}', `{? ${'k'.repeat(1025)} : 1}`])('is left alone when it is not a plain mapping: %s', (frontmatter) => {
    const text = `---\n${frontmatter}\n---\n\n# A\n`;

    expect(expandFlowFrontmatter(text)).toBe(text);
  });

  test.each([
    ['{} # note', '# note'],
    ['{ # keep {}\n}', '# keep {}'],
    ['{id: 9007199254740993}', 'id: 9007199254740993'],
    ['{title: {{title}}}', 'title: {{title}}'],
    ['{title: *missing}', 'title: *missing'],
    ['{"a":1, b, c: }', '"a": 1\nb:\nc:'],
    ['{a: {\n  b: 1\n}, c: 2} # note', 'a: {\n    b: 1\n  }\nc: 2\n# note'],
    ['{a: 1, # one\n  # two\n  b: 2 # three\n  # four\n}', '# one\na: 1\n# two\n# three\nb: 2\n# four'],
    ['{ # first\n  a: # why\n    1\n}', '# first\n# why\na: 1'],
    ['{a: &x 1, b: *x, &k c: !!str 2, !<tag:yaml.org,2002:str> d: 3}', 'a: &x 1\nb: *x\n&k c: !!str 2\n!<tag:yaml.org,2002:str> d: 3'],
    ['{? a : "x # y", url: https://a.b/#c}', 'a: "x # y"\nurl: https://a.b/#c'],
    ['{a: [1, # one\n  2], b: 3} # end', 'a: [1, # one\n    2]\nb: 3\n# end'],
    ['{a: [1] # one\n  # two\n  , b, # three\n c: 3}', '# one\na: [1]\n# two\n# three\nb:\nc: 3'],
    ['{"a" : "x\n\n  y"}', '"a": "x\n  \n    y"'],
    ['{name\u00a0: 1, name: \u00a02\u00a0}', 'name\u00a0: 1\nname: \u00a02\u00a0'],
    ['# top\n{a: 1}\n# bottom', '# top\na: 1\n# bottom'],
  ])('keeps the source text of comments and values: %s', (frontmatter, expected) => {
    const once = expandFlowFrontmatter(`---\n${frontmatter}\n---\n`);

    expect(once).toBe(`---\n${expected}\n---\n`);
    expect(expandFlowFrontmatter(once)).toBe(once);
    if (!frontmatter.includes('*missing') && !frontmatter.includes('{{')) {
      expect(loadYAML(expected)).toEqual(loadYAML(frontmatter));
    }
  });

  test('keeps comments away from the rules that rewrite array lines', () => {
    const arrayRules = settingsWithRules({
      'format-tags-in-yaml': {enabled: true},
      'dedupe-yaml-array-values': {enabled: true},
      'format-yaml-array': {enabled: true, 'default-array-style': 'multi-line'},
    });
    const once = lintFixture('---\n{tags: [x], # one\n aliases: [y], # two\n other: [p, q] # three\n}\n---\n', arrayRules);

    expect(once).toBe('---\n# one\ntags: [x]\n# two\naliases: [y]\n# three\nother:\n  - p\n  - q\n---\n');
    expect(lintFixture(once, arrayRules)).toBe(once);
  });

  test('is left alone when no YAML rule is enabled', () => {
    const text = '---\n{tags: [x]}\n---\n\n# A\n';

    expect(lintFixture(text, settingsWithOnly('line-break-at-document-end'))).toBe(text);
  });

  test('is expanded when only the timestamp is updated', () => {
    const output = new RulesRunner().runYAMLTimestampByItself({
      oldText: '---\n{}\n---\n',
      fileInfo: {name: 'a', path: 'a.md', createdAtFormatted: '2026-09-21T10:00:00Z', modifiedAtFormatted: '2026-09-21T10:00:00Z'},
      settings: settings(),
      momentLocale: 'en',
      getCurrentTime: () => moment('2026-09-21T10:00:00Z'),
      defaultMisspellings: new Map(),
    });

    expect(output).toBe(`---\n${stamps}---\n`);
  });
});

describe('comments in frontmatter arrays', () => {
  const commented = [
    'aliases: [x, x] # why',
    'aliases:\n  - x # why\n  - x',
    'aliases:\n  - x\n# why\n  - x',
    'aliases: # why\n  - x\n  - x',
    'aliases: [x, # why\n  x]',
    'aliases: x, x # why',
    'tags: [x, x] # why #1',
    'tags:\n  - x # why\n  - x',
    'other: [x, x] # why',
  ];
  const lintWith = (rule: string, text: string) => lintFixture(text, settingsWithRules({'format-tags-in-yaml': {enabled: true}, [rule]: {enabled: true}}));

  test.each(['dedupe-yaml-array-values', 'sort-yaml-array-values', 'format-yaml-array', 'move-tags-to-yaml', 'yaml-title-alias'].flatMap((rule) =>
    commented.map((frontmatter) => [rule, frontmatter])))('%s keeps %s', (rule, frontmatter) => {
    expect(rules.some(({alias}) => alias === rule)).toBe(true);
    const once = lintWith(rule, `---\n${frontmatter}\n---\n\nBody #new\n`);

    expect(once).toContain(`${frontmatter}\n`);
    expect(() => loadYAML(getYAMLText(once))).not.toThrow();
    expect(lintWith(rule, once)).toBe(once);
  });

  test('other arrays are still rewritten, also when a comment for the next key follows', () => {
    expect(lintWith('dedupe-yaml-array-values', '---\naliases: [x, x] # why\nother: [z, z]\nmore:\n  - "a # b"\n  - "a # b"\n# about url\nurl: https://a.b/#c\n---\n'))
        .toBe('---\naliases: [x, x] # why\nother: [z]\nmore:\n  - "a # b"\n# about url\nurl: https://a.b/#c\n---\n');
  });

  test('tag hashes are still removed next to a comment', () => {
    expect(lintFixture('---\ntags: [#a, #b] # c #1\n---\n', settingsWithOnly('format-tags-in-yaml'))).toBe('---\ntags: [a, b] # c #1\n---\n');
    expect(lintFixture('---\ntags:\n  - #a # c\n  # d\n  - b\n---\n', settingsWithOnly('format-tags-in-yaml'))).toBe('---\ntags:\n  - a # c\n  # d\n  - b\n---\n');
    expect(lintFixture('---\ntags:\n  - x #why\n  #d\n  - "#a" #e\n  - #b\n---\n', settingsWithOnly('format-tags-in-yaml'))).toBe('---\ntags:\n  - x #why\n  #d\n  - "a" #e\n  - b\n---\n');
  });
});
