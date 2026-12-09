// NATS subjects are `.`-separated tokens. In an address, `*` matches exactly
// one token, a final `>` matches one or more, and `{parameter}` one token.
import { matchesTokens, type TokenRules } from "./tokens";
import type { DestinationProtocol } from "./types";

const RULES: TokenRules = {
  separator: ".",
  one: "*",
  many: { token: ">", min: 1, lastOnly: true },
};

// nats-server accepts empty tokens (`foo.`, `a..b`) unless the client connects
// with `pedantic: true`, so a wildcard matching one is reported, not failed.
const STRICT_RULES: TokenRules = { ...RULES, nonEmptyWildcards: true };

export const nats: DestinationProtocol = {
  protocols: ["nats"],
  check(destination, channel) {
    const { address } = channel;
    if (typeof address !== "string") {
      return { status: "skip" };
    }
    if (matchesTokens(address, destination, STRICT_RULES)) {
      return { status: "match" };
    }
    if (matchesTokens(address, destination, RULES)) {
      return {
        status: "unvalidatable",
        reason:
          "an address wildcard matched an empty token; NATS accepts this by default but rejects it when the client connects with `pedantic: true`",
        spec: { location: ".address", value: address },
      };
    }
    return {
      status: "mismatch",
      against: "the channel address",
      expected: address,
      spec: { location: ".address", value: address },
    };
  },
};
