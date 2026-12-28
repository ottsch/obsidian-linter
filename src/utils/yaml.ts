import {getTextInLanguage} from '../lang/helpers';
import {escapeDollarSigns, yamlRegex} from './regex';
import {isNumeric} from './strings';
import {parse, parseDocument, Document, stringify, CST, YAMLMap, isMap} from 'yaml';
import {YamlNode} from '../typings/yaml';

export const OBSIDIAN_TAG_KEY_SINGULAR = 'tag';
export const OBSIDIAN_TAG_KEY_PLURAL = 'tags';
export const OBSIDIAN_TAG_KEYS = [OBSIDIAN_TAG_KEY_SINGULAR, OBSIDIAN_TAG_KEY_PLURAL];
export const OBSIDIAN_ALIAS_KEY_SINGULAR = 'alias';
export const OBSIDIAN_ALIAS_KEY_PLURAL = 'aliases';
export const OBSIDIAN_ALIASES_KEYS = [OBSIDIAN_ALIAS_KEY_SINGULAR, OBSIDIAN_ALIAS_KEY_PLURAL];
export const DEFAULT_LINTER_ALIASES_HELPER_KEY = 'linter-yaml-title-alias';
export const DISABLED_RULES_KEY = 'disabled rules';

/**
 * Adds an empty YAML block to the text if it doesn't already have one.
 * @param {string} text - The text to process
 * @return {string} The processed text with a YAML block
 */
export function initYAML(text: string): string {
  if (text.match(yamlRegex) === null) {
    text = '---\n---\n' + text;
  }
  return text;
}

export function getYAMLText(text: string): string | null {
  const yaml = text.match(yamlRegex);
  if (!yaml) {
    return null;
  }

  return yaml[1];
}

export function formatYAML(text: string, func: (text: string) => string): string {
  const oldYamlMatch = text.match(yamlRegex);
  if (!oldYamlMatch) {
    return text;
  }

  const oldYaml = oldYamlMatch[0];
  const newYaml = func(oldYaml );
  text = text.replace(oldYaml, escapeDollarSigns(newYaml));

  return text;
}

// String.trim would also drop characters YAML counts as content, such as a no-break space.
function trimYamlWhitespace(value: string): string {
  return value.replace(/^[ \t\n]+|[ \t\n]+$/g, '');
}

/**
 * Writes frontmatter that is a flow mapping (`{}` or `{tags: [x]}`) as block YAML, because rules
 * insert and move keys line by line, which breaks a flow mapping. It is built from source tokens,
 * since serializing the values again would round large integers and rewrite `{{template}}` values.
 * Invalid YAML and mappings with keys a block line cannot hold, such as a bare `{{template}}`, are left alone.
 * @param {string} text - The text to process
 * @return {string} The text with block frontmatter
 */
export function expandFlowFrontmatter(text: string): string {
  const source = getYAMLText(text);
  if (!source?.includes('{')) {
    return text;
  }

  const doc = parseDocument(source, {keepSourceTokens: true});
  const map = doc.contents;
  if (doc.errors.length > 0 || !isMap(map) || !map.flow || map.anchor || map.tag) {
    return text;
  }

  const lines = [source.slice(0, map.range[0])];
  // Collects the anchor and tag for the next key or value. Comments get their own line, above the entry
  // they trail, because the rules that rewrite arrays and tags break on a comment at the end of the line.
  const takeProperties = (tokens: CST.SourceToken[], followsEntry: boolean): string => {
    let properties = '';
    for (const token of tokens) {
      if (token.type === 'newline') {
        followsEntry = false;
      } else if (token.type === 'comment' && followsEntry) {
        lines.splice(-1, 0, token.source);
      } else if (token.type === 'comment') {
        lines.push(token.source);
      } else if (token.type === 'anchor' || token.type === 'tag') {
        properties += `${token.source} `;
      }
    }

    return properties;
  };

  let followsEntry = false;
  for (const {start, key, sep, value} of (map.srcToken as CST.FlowCollection).items) {
    const keyProperties = takeProperties(start, followsEntry);
    if (!key && !sep && !value) {
      continue; // only comments or whitespace
    }

    const keyText = key ? trimYamlWhitespace(CST.stringify(key)) : '';
    if (!CST.isScalar(key) || key.type === 'alias' || keyText.includes('\n') ||
      keyProperties.length + keyText.length > 1024) { // YAML's limit for a key without `?`
      return text;
    }

    const valueProperties = takeProperties(sep ?? [], false);
    // a comment after a value belongs to the value's token, for a collection after its closing bracket
    const endTokens = value && 'end' in value ? value.end ?? [] : [];
    const valueEnd = endTokens.slice(endTokens.findIndex((token) => token.type === 'flow-seq-end' || token.type === 'flow-map-end') + 1);
    const valueText = value ? CST.stringify(value) : '';
    const valueSource = valueText.slice(0, valueText.length - valueEnd.map((token) => token.source).join('').length);
    // continuation lines have to be indented deeper than the key
    lines.push(`${keyProperties}${keyText}: ${valueProperties}${trimYamlWhitespace(valueSource).replace(/\n/g, '\n  ')}`);
    takeProperties(valueEnd, true);
    followsEntry = !valueEnd.some((token) => token.type === 'newline');
  }

  lines.push(source.slice(map.range[1]));
  const block = lines.map(trimYamlWhitespace).filter((line) => line !== '').join('\n');
  return formatYAML(text, () => block === '' ? '---\n---' : `---\n${block}\n---`);
}

function getYamlSectionRegExp(rawKey: string, allowNestedKey: boolean = true): RegExp {
  if (allowNestedKey) {
    return new RegExp(`^([\\t ]*)${rawKey}:[ \\t]*(\\S.*|(?:(?:\\n *- \\S.*)|((?:\\n *- *))*|(\\n([ \\t]+[^\\n]*))*)*)\\n`, 'm');
  }

  return new RegExp(`^${rawKey}:[ \\t]*(\\S.*|(?:(?:\\n *- \\S.*)|((?:\\n *- *))*|(\\n([ \\t]+[^\\n]*))*)*)\\n`, 'm');
}

export function setYamlSection(yaml: string, rawKey: string, rawValue: string): string {
  const yamlSectionEscaped = `${rawKey}:${rawValue}\n`;
  let isReplaced = false;
  let result = yaml.replace(getYamlSectionRegExp(rawKey), (_, $1: string) => {
    isReplaced = true;
    return $1 + yamlSectionEscaped;
  });
  if (!isReplaced) {
    result = `${yaml}${yamlSectionEscaped}`;
  }
  return result;
}

export function getYamlSectionValue(yaml: string, rawKey: string, allowNestedKey: boolean = true): string | null {
  const match = yaml.match(getYamlSectionRegExp(rawKey, allowNestedKey));
  if (match == null) {
    return null;
  }

  let result = match[2];
  if (!allowNestedKey) {
    result = match[1];
  }

  return result;
}

export function removeYamlSection(yaml: string, rawKey: string, allowNestedKey: boolean = true): string {
  const result = yaml.replace(getYamlSectionRegExp(rawKey, allowNestedKey), '');
  return result;
}

export function loadYAML(yaml_text: string): null | object {
  if (yaml_text == null) {
    return null;
  }

  // replacing tabs at the beginning of new lines with 2 spaces fixes loading YAML that has tabs at the start of a line
  // https://github.com/platers/obsidian-linter/issues/157
  const parsed_yaml = parse(yaml_text.replace(/\n(\t)+/g, '\n  ')) as unknown;
  if (parsed_yaml == null) {
    return {};
  }

  return parsed_yaml;
}

/**
 * Gets the top-level keys whose value has a comment in it or after it on the same line. The array
 * helpers below split values as text, so they would make such a comment part of an item.
 * @param {string} yaml - The YAML without its `---` lines
 * @return {Set<string>} The keys to leave as they are written
 */
export function getKeysWithComments(yaml: string): Set<string> {
  const keys = new Set<string>();
  const map = yaml.includes('#') ? parseDocument(yaml, {keepSourceTokens: true}).contents : null;
  if (!isMap(map)) {
    return keys;
  }

  for (const {key, srcToken} of map.items) {
    const comments: number[] = [];
    let contentEnd = 0;
    const visit = (token: unknown): void => {
      if (Array.isArray(token)) {
        token.forEach(visit);
      } else if (token && typeof token === 'object') {
        const {type, offset, source, ...children} = token as CST.SourceToken;
        if (type === 'comment') {
          comments.push(offset);
        } else if (source?.trim()) {
          contentEnd = Math.max(contentEnd, offset + source.length);
        }

        Object.values(children).forEach(visit);
      }
    };
    visit([srcToken?.sep, srcToken?.value]);

    // an unindented comment line below the value is about the next key
    if (comments.some((offset) => offset < contentEnd || yaml[offset - 1] !== '\n')) {
      keys.add(String(key));
    }
  }

  return keys;
}

/**
 * Loads the YAML for a rule that rewrites arrays, without the keys that have to stay as written.
 * @param {string} text - The YAML with its `---` lines
 * @return {null | object} The values the rule may rewrite
 */
export function loadYAMLForArrayRules(text: string): null | object {
  const yamlText = text.replace('---\n', '').replace('\n---', '');
  const yaml = loadYAML(yamlText);
  if (!yaml) {
    return yaml;
  }

  const keysWithComments = getKeysWithComments(yamlText);
  return Object.fromEntries(Object.entries(yaml).filter(([key]) => !keysWithComments.has(key)));
}

export function parseYAML(yaml_text: string): null | Document {
  if (yaml_text == null) {
    return null;
  }

  // replacing tabs at the beginning of new lines with 2 spaces fixes loading YAML that has tabs at the start of a line
  // https://github.com/platers/obsidian-linter/issues/157
  const parsed_yaml = parseDocument(yaml_text.replace(/\n(\t)+/g, '\n  '), {keepSourceTokens: true});
  if (parsed_yaml == null) {
    return null;
  }

  return parsed_yaml;
}

export function getEmptyDocument(doc: Document): Document {
  const newDocument = new Document(doc.options);
  newDocument.contents = new YAMLMap();

  const originalToken = doc.contents?.srcToken as CST.FlowCollection;
  newDocument.contents.srcToken = {
    offset: originalToken.offset,
    type: originalToken.type,
    indent: originalToken.indent,
    start: originalToken.start,
    end: originalToken.end,
    items: [] as CST.CollectionItem[],
  };

  return newDocument;
}

export function astToString(ast: Document): string {
  if (!ast || !ast.contents || !ast.contents.srcToken) {
    return '';
  }

  const items = (ast.contents as YamlNode).items as YamlNode[];
  if (!items || items.length == 0) {
    return '';
  }

  return CST.stringify(ast.contents.srcToken);
}

export enum TagSpecificArrayFormats {
  SingleStringSpaceDelimited = 'single string space delimited',
  SingleLineSpaceDelimited = 'single-line space delimited',
}

export enum SpecialArrayFormats {
  SingleStringToSingleLine = 'single string to single-line',
  SingleStringToMultiLine = 'single string to multi-line',
  SingleStringCommaDelimited = 'single string comma delimited',
}

export enum NormalArrayFormats {
  SingleLine = 'single-line',
  MultiLine = 'multi-line',
}

export type QuoteCharacter = '\'' | '"';

/**
 * Formats the YAML array value passed in with the specified format.
 * @param {string | string[]} value The value(s) that will be used as the parts of the array that is assumed to already be broken down into the appropriate format to be put in the array.
 * @param {NormalArrayFormats | SpecialArrayFormats | TagSpecificArrayFormats} format The format that the array should be converted into.
 * @param {string} defaultEscapeCharacter The character escape to use around the value if a specific escape character is not needed.
 * @param {boolean} removeEscapeCharactersIfPossibleWhenGoingToMultiLine Whether or not to remove no longer needed escape values when converting to a multi-line format.
 * @param {boolean} escapeNumericValues Whether or not to escape any numeric values found in the array.
 * @return {string} The formatted array in the specified YAML/obsidian YAML format.
 */
export function formatYamlArrayValue(value: string | string[], format: NormalArrayFormats | SpecialArrayFormats | TagSpecificArrayFormats, defaultEscapeCharacter: QuoteCharacter, removeEscapeCharactersIfPossibleWhenGoingToMultiLine: boolean, escapeNumericValues: boolean = false): string {
  if (typeof value === 'string') {
    value = [value];
  }

  // handle default values here
  if (value == null || value.length === 0) {
    return getDefaultYAMLArrayValue(format);
  }

  // handle escaping numeric values and the removal of escape characters where applicable for multiline arrays
  const shouldRemoveEscapeCharactersIfPossible = removeEscapeCharactersIfPossibleWhenGoingToMultiLine && (format == NormalArrayFormats.MultiLine || (format == SpecialArrayFormats.SingleStringToMultiLine && value.length > 1));
  if (escapeNumericValues || shouldRemoveEscapeCharactersIfPossible) {
    for (let i = 0; i < value.length; i++) {
      let currentValue = value[i];
      const valueIsEscaped = isValueEscapedAlready(currentValue);
      if (valueIsEscaped) {
        currentValue = currentValue.substring(1, currentValue.length - 1);
      }

      const shouldRequireEscapeOfCurrentValue = escapeNumericValues && isNumeric(currentValue);
      if (valueIsEscaped && shouldRequireEscapeOfCurrentValue) {
        continue; // when dealing with numbers that we need escaped, we don't want to remove that escaping for multiline arrays
      } else if (shouldRequireEscapeOfCurrentValue || (valueIsEscaped && shouldRemoveEscapeCharactersIfPossible)) {
        value[i] = escapeStringIfNecessaryAndPossible(currentValue, defaultEscapeCharacter, shouldRequireEscapeOfCurrentValue);
      }
    }
  }

  // a multi-line item (a block scalar or a continued plain scalar) is raw YAML that only parses on its own lines
  if (value.some((item) => item.includes('\n'))) {
    return convertStringArrayToMultilineArray(value);
  }

  // handle the values that are present based on the format of the array
  /* eslint-disable no-fallthrough -- we are falling through here because it makes the most sense for the cases below */
  switch (format) {
    case SpecialArrayFormats.SingleStringToSingleLine:
      if (value.length === 1) {
        return ' ' + value[0];
      }
    case NormalArrayFormats.SingleLine:
      // make sure that any values with a comma get properly escaped first
      for (let i = 0; i < value.length; i++) {
        if (value[i].includes(',') && !isValueEscapedAlready(value[i])) {
          value[i] = escapeStringIfNecessaryAndPossible(value[i], defaultEscapeCharacter, true);
        }
      }

      return ' ' + convertStringArrayToSingleLineArray(value);
    case SpecialArrayFormats.SingleStringToMultiLine:
      if (value.length === 1) {
        return ' ' + value[0];
      }
    case NormalArrayFormats.MultiLine:
      return convertStringArrayToMultilineArray(value);
    case TagSpecificArrayFormats.SingleStringSpaceDelimited:
      if (value.length === 1) {
        return ' ' + value[0];
      }

      return ' ' + value.join(' ');
    case SpecialArrayFormats.SingleStringCommaDelimited:
      // make sure that any values with a comma get properly escaped first
      for (let i = 0; i < value.length; i++) {
        if (value[i].includes(',') && !isValueEscapedAlready(value[i])) {
          value[i] = escapeStringIfNecessaryAndPossible(value[i], defaultEscapeCharacter, true);
        }
      }

      if (value.length === 1) {
        return ' ' + value[0];
      }

      return ' ' + value.join(', ');
    case TagSpecificArrayFormats.SingleLineSpaceDelimited:
      if (value.length === 1) {
        return ' ' + value[0];
      }

      return ' ' + convertStringArrayToSingleLineArray(value).replaceAll(', ', ' ');
  }
  /* eslint-enable no-fallthrough -- needed to renable fallthrough checks disabled above */
}

function getDefaultYAMLArrayValue(format: NormalArrayFormats | SpecialArrayFormats | TagSpecificArrayFormats): string {
   
  switch (format) {
    case NormalArrayFormats.SingleLine:
    case TagSpecificArrayFormats.SingleLineSpaceDelimited:
    case NormalArrayFormats.MultiLine:
      return ' []';
    case SpecialArrayFormats.SingleStringToSingleLine:
    case SpecialArrayFormats.SingleStringToMultiLine:
    case TagSpecificArrayFormats.SingleStringSpaceDelimited:
    case SpecialArrayFormats.SingleStringCommaDelimited:
      return ' ';
  }
   
}

function convertStringArrayToSingleLineArray(arrayItems: string[]): string {
  if (arrayItems == null || arrayItems.length === 0) {
    return '[]';
  }

  return '[' + arrayItems.join(', ') + ']';
}

function convertStringArrayToMultilineArray(arrayItems: string[]): string {
  if (arrayItems == null || arrayItems.length === 0) {
    return '[]';
  }

  return '\n  - ' + arrayItems.join('\n  - ');
}

/**
 * Parses single-line and multi-line arrays into an array that can be used for formatting down the line
 * @param {string} value The value to see about parsing if it is a sing-line or multi-line array
 * @return {null|string|string[]} The original value if it was not a single or multi-line array or the an array of the values from the array (multi-line arrays will have empty values removed)
 */
export function splitValueIfSingleOrMultilineArray(value: string): null | string | string[] {
  if (value == null || value.length === 0) {
    return null;
  }

  value = value.trimEnd();
  if (value.startsWith('[')) {
    value = value.substring(1);

    if (value.endsWith(']')) {
      value = value.substring(0, value.length - 1);
    }

    // accounts for an empty single line array which can then be converted as needed later on
    if (value.length === 0) {
      return null;
    }

    const arrayItems = convertYAMLStringToArray(value, ',') ?? [];

    return arrayItems.filter((el: string) => {
      return el != '';
    });
  }

  if (value.includes('\n')) {
    let arrayItems = value.split(/[ \t]*\n[ \t]*-[ \t]*/);
    arrayItems.splice(0, 1);

    // multi-line arrays are written at a two-space indent; move continuation lines with their dash so
    // block scalars, including ones with an explicit indentation indicator, keep their value
    const shift = 2 - (value.match(/\n( *)-/)?.[1].length ?? 2);
    if (shift > 0) {
      arrayItems = arrayItems.map((item) => item.replace(/\n(?=[^\n])/g, '\n' + ' '.repeat(shift)));
    } else if (shift < 0) {
      arrayItems = arrayItems.map((item) => item.replace(new RegExp(`\n {0,${-shift}}`, 'g'), '\n'));
    }

    arrayItems = arrayItems.filter((el: string) => {
      return el != '';
    });

    if (arrayItems == null || arrayItems.length === 0 ) {
      return null;
    }

    return arrayItems;
  }

  return value;
}

/**
 * Converts the tag string to the proper split up values based on whether or not it is already an array and if it has delimiters.
 * @param {string | string[]} value The value that is already good to go or needs to be split on a comma or spaces.
 * @return {string} The converted tag key value that should account for its obsidian formats.
 */
export function convertTagValueToStringOrStringArray(value: string | string[]): string[] {
  if (value == null) {
    return [];
  }

  const tags: string[] = [];
  let originalTagValues: string[];
  if (Array.isArray(value)) {
    originalTagValues = value;
  } else if (value.includes(',')) {
    originalTagValues = convertYAMLStringToArray(value, ',') ?? [];
  } else {
    originalTagValues = convertYAMLStringToArray(value, ' ') ?? [];
  }

  for (const tagValue of originalTagValues) {
    tags.push(tagValue.trim());
  }

  return tags;
}

/**
 * Converts the alias over to the appropriate array items for formatting taking into account obsidian formats.
 * @param {string | string[]} value The value of the aliases key that may need to be split into the appropriate parts.
 * @return {string} The alias value converted to the appropriate array items for formatting.
 */
export function convertAliasValueToStringOrStringArray(value: string | string[]): string[] {
  if (typeof value === 'string') {
    return convertYAMLStringToArray(value, ',') ?? [];
  }

  return value;
}

export function convertYAMLStringToArray(value: string, delimiter: string = ','): null|string[] {
  if (value == '' || value == null) {
    return null;
  }

  if (delimiter.length > 1) {
    throw new Error(getTextInLanguage('logs.invalid-delimiter-error-message'));
  }

  const arrayItems: string[] = [];
  let currentItem = '';
  let index = 0;
  while (index < value.length) {
    const currentChar = value.charAt(index);

    if (currentChar === delimiter) {
      // case where you find a delimiter
      arrayItems.push(currentItem.trim());
      currentItem = '';
    } else if (currentChar === '"' || currentChar === '\'') {
      // if there is an escape character check to see if there is a closing escape character and if so, skip to it as the next part of the value
      const endOfEscapedValue = value.indexOf(currentChar, index+1);
      if (endOfEscapedValue != -1) {
        currentItem += value.substring(index, endOfEscapedValue + 1);
        index = endOfEscapedValue;
      } else {
        currentItem += currentChar;
      }
    } else {
      currentItem += currentChar;
    }

    index++;
  }

  if (currentItem.trim() != '') {
    arrayItems.push(currentItem.trim());
  }

  return arrayItems;
}

/**
 * Returns whether or not the YAML string value is already escaped
 * @param {string} value The YAML string to check if it is already escaped
 * @return {boolean} Whether or not the YAML string value is already escaped
 */
export function isValueEscapedAlready(value: string): boolean {
  return value.length > 1 && ((value.startsWith('\'') && value.endsWith('\'')) ||
    (value.startsWith('"') && value.endsWith('"')));
}

/**
 * Escapes the provided string value if it has a colon with a space after it, a single quote, or a double quote, but not a single and double quote.
 * @param {string} value The value to escape if possible
 * @param {string} defaultEscapeCharacter The character escape to use around the value if a specific escape character is not needed.
 * @param {boolean} forceEscape Whether or not to force the escaping of the value provided.
 * @param {boolean} skipValidation Whether or not to ensure that the result string could be unescaped back to the value.
 * @return {string} The escaped value if it is either necessary or forced and the provided value if it cannot be escaped, is escaped,
 * or does not need escaping and the force escape is not used.
 */
export function escapeStringIfNecessaryAndPossible(value: string, defaultEscapeCharacter: QuoteCharacter, forceEscape: boolean = false, skipValidation: boolean = false): string {
  const basicEscape = basicEscapeString(value, defaultEscapeCharacter, forceEscape);
  if (skipValidation) {
    return basicEscape;
  }

  try {
    const unescaped = parse(basicEscape, {logLevel: 'error'}) as string;
    if (unescaped === value) {
      return basicEscape;
    }
  } catch {
    // invalid YAML
  }

  const escapeWithDefaultCharacter = stringify(value, {
    lineWidth: -1,
    quotingType: defaultEscapeCharacter,
    forceQuotes: forceEscape,
  }).slice(0, -1);

  const escapeWithOtherCharacter = stringify(value, {
    lineWidth: -1,
    quotingType: defaultEscapeCharacter == '"' ? '\'' : '"',
    forceQuotes: forceEscape,
  }).slice(0, -1);

  if (escapeWithOtherCharacter === value || escapeWithOtherCharacter.length < escapeWithDefaultCharacter.length) {
    return escapeWithOtherCharacter;
  }

  return escapeWithDefaultCharacter;
}

function basicEscapeString(value: string, defaultEscapeCharacter: QuoteCharacter, forceEscape: boolean = false): string {
  if (isValueEscapedAlready(value)) {
    return value;
  }

  // if there is no single quote, double quote, or colon to escape, skip this substring
  const substringHasSingleQuote = value.includes('\'');
  const substringHasDoubleQuote = value.includes('"');
  const substringHasColonWithSpaceAfterIt = value.includes(': ');
  if (!substringHasSingleQuote && !substringHasDoubleQuote && !substringHasColonWithSpaceAfterIt && !forceEscape) {
    return value;
  }

  // if the substring already has a single quote and a double quote, there is nothing that can be done to escape the substring
  if (substringHasSingleQuote && substringHasDoubleQuote) {
    return value;
  }

  if (substringHasSingleQuote) {
    return `"${value}"`;
  } else if (substringHasDoubleQuote) {
    return `'${value}'`;
  }

  // the line must have a colon with a space
  return `${defaultEscapeCharacter}${value}${defaultEscapeCharacter}`;
}

export function getExactDisabledRuleValue(yaml_text: string): string[] {
  const disabledRulesValue = getYamlSectionValue(yaml_text, DISABLED_RULES_KEY);
  if (disabledRulesValue == null) {
    return [];
  }

  let disabledRulesKeyAndValue = disabledRulesValue.includes('\n') ? `${DISABLED_RULES_KEY}:\n` : `${DISABLED_RULES_KEY}: `;
  disabledRulesKeyAndValue += disabledRulesValue;

  const parsed_yaml = loadYAML(disabledRulesKeyAndValue);
  let disabled_rules = (parsed_yaml as { 'disabled rules': string[] | string })[
      'disabled rules'
  ];
  if (!disabled_rules) {
    return [];
  }

  if (typeof disabled_rules === 'string') {
    disabled_rules = [disabled_rules];
  }

  return disabled_rules;
}
