import DedupeYamlArrayValues from '../src/rules/dedupe-yaml-array-values';
import dedent from 'ts-dedent';
import {ruleTest} from './common';

ruleTest({
  RuleBuilderClass: DedupeYamlArrayValues,
  testCases: [
    {
      testName: 'An alias array with a folded block-scalar item stays a multi-line array instead of becoming invalid single-line YAML',
      before: dedent`
        ---
        aliases:
          - >-
            1-methyl-2-((1,2,2-trimethylbicyclo[3.1.0]hex-3-yl)methyl)cyclopropane
            methanol
          - Javanol
          - Javanol
        ---
      `,
      after: dedent`
        ---
        aliases:
          - >-
            1-methyl-2-((1,2,2-trimethylbicyclo[3.1.0]hex-3-yl)methyl)cyclopropane
            methanol
          - Javanol
        ---
      `,
    },
    {
      testName: 'A tag array with an anchored literal block-scalar item keeps the item and its anchor as written',
      before: dedent`
        ---
        tags:
          - &note |-
            first
            second
          - plain
        ---
      `,
      after: dedent`
        ---
        tags:
          - &note |-
            first
            second
          - plain
        ---
      `,
    },
    {
      testName: 'Block-scalar items from a four-space sequence move with their dash and keep an explicit indentation indicator\'s value',
      before: dedent`
        ---
        aliases:
            - |2-
              first
              second
            - 123
        ---
      `,
      after: dedent`
        ---
        aliases:
          - |2-
            first
            second
          - "123"
        ---
      `,
    },
  ],
});
