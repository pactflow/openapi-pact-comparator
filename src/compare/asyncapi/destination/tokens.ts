export interface SegmentMatcher {
  test(value: string): boolean;
}

type SegmentPart = { literal: string } | { minLength: number };

// Each `{parameter}` matches one or more characters other than those in
// `excluded`; the rest of the segment is literal. Adjacent parameters merge
// into one that needs a character each. The table is filled from the last part
// back, so each (part, position) state is computed once and a failed match
// cannot backtrack.
export const segmentPattern = (
  pattern: string,
  excluded: string,
): SegmentMatcher => {
  const parts: SegmentPart[] = [];
  pattern.split(/(\{[^{}]+\})/).forEach((text, i) => {
    if (i % 2 === 1) {
      const previous = parts[parts.length - 1];
      if (previous && "minLength" in previous) {
        previous.minLength++;
      } else {
        parts.push({ minLength: 1 });
      }
    } else if (text !== "") {
      parts.push({ literal: text });
    }
  });

  return {
    test(value) {
      const { length } = value;
      // matches[pos]: the parts from `i` on match value[pos..].
      let matches = new Array<boolean>(length + 1).fill(false);
      matches[length] = true;
      for (let i = parts.length - 1; i >= 0; i--) {
        const part = parts[i];
        const current = new Array<boolean>(length + 1).fill(false);
        if ("literal" in part) {
          for (let pos = 0; pos + part.literal.length <= length; pos++) {
            current[pos] =
              value.startsWith(part.literal, pos) &&
              matches[pos + part.literal.length];
          }
        } else {
          // A parameter from pos ends at some e in [pos + minLength, reach],
          // where `reach` is the first excluded character at or after pos.
          const prefix = [0];
          for (const matched of matches) {
            prefix.push(prefix[prefix.length - 1] + (matched ? 1 : 0));
          }
          let reach = length;
          for (let pos = length; pos >= 0; pos--) {
            if (pos < length && excluded.includes(value[pos])) {
              reach = pos;
            }
            const from = pos + part.minLength;
            current[pos] =
              from <= reach && prefix[reach + 1] - prefix[from] > 0;
          }
        }
        matches = current;
      }
      return matches[0];
    },
  };
};

export interface TokenRules {
  separator: string;
  // Matches exactly one token, e.g. NATS and AMQP `*`.
  one?: string;
  // Matches at least `min` tokens, e.g. NATS `>` (last only) or AMQP `#`.
  many?: { token: string; min: 0 | 1; lastOnly: boolean };
  // A wildcard may not consume an empty token (e.g. `foo.*` vs `foo.`).
  nonEmptyWildcards?: boolean;
}

// matches[p][v]: pattern tokens from p match value tokens from v. Filled from
// the end so each state is computed once.
const matchTokens = (
  pattern: string[],
  value: string[],
  rules: TokenRules,
): boolean => {
  const { many, one, nonEmptyWildcards } = rules;
  const matches = Array.from({ length: pattern.length + 1 }, () =>
    new Array<boolean>(value.length + 1).fill(false),
  );
  matches[pattern.length][value.length] = true;
  for (let p = pattern.length - 1; p >= 0; p--) {
    const head = pattern[p];
    const isLast = p === pattern.length - 1;
    if (many && head === many.token && (!many.lastOnly || isLast)) {
      // Matches zero or more tokens from v when `matches[p + 1][w]` holds for
      // some w >= v + min.
      // With `nonEmptyWildcards`, the run of consumed tokens stops at the first
      // empty one, so the window of reachable w restarts there.
      let anyFrom = false;
      for (let v = value.length; v >= 0; v--) {
        const empty = nonEmptyWildcards && value[v] === "";
        if (empty) {
          anyFrom = false;
        }
        if (v + many.min <= value.length && (!empty || many.min === 0)) {
          anyFrom ||= matches[p + 1][v + many.min];
        }
        matches[p][v] = anyFrom;
      }
      continue;
    }
    const segment =
      head === one ? undefined : segmentPattern(head, rules.separator);
    for (let v = value.length - 1; v >= 0; v--) {
      const tokenMatches = segment
        ? segment.test(value[v])
        : !nonEmptyWildcards || value[v] !== "";
      matches[p][v] = matches[p + 1][v + 1] && tokenMatches;
    }
  }
  return matches[0][0];
};

export const matchesTokens = (
  address: string,
  destination: string,
  rules: TokenRules,
): boolean =>
  matchTokens(
    address.split(rules.separator),
    destination.split(rules.separator),
    rules,
  );
