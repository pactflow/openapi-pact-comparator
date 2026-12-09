import { describe, expect, it } from "vitest";

import { amqp, parseRabbitMqAddress } from "./amqp";

describe("parseRabbitMqAddress", () => {
  it.each([
    ["/queues/my-queue", { queue: "my-queue" }],
    ["/exchanges/events", { exchange: "events" }],
    [
      "/exchanges/events/audit.events.users",
      { exchange: "events", routingKey: "audit.events.users" },
    ],
    [
      "/exchanges/amq.direct/my-routing_key%2F123",
      { exchange: "amq.direct", routingKey: "my-routing_key/123" },
    ],
    ["/exchanges/events/", { exchange: "events", routingKey: "" }],
    ["audit.events.users", undefined],
    ["/queues/", undefined],
    ["/queues/a/b", undefined],
    ["/exchange/events/key", undefined],
    ["/exchanges/%E0%A4%A", undefined],
  ])("%s", (value, expected) => {
    expect(parseRabbitMqAddress(value)).toEqual(expected);
  });
});

const topicChannel = (address: string) => ({
  address,
  bindings: {
    amqp: { is: "routingKey", exchange: { name: "events", type: "topic" } },
  },
});

describe("amqp", () => {
  it.each([
    ["regions.na.cities.*", "regions.na.cities.toronto", "match"],
    ["regions.na.cities.*", "regions.na.cities", "mismatch"],
    ["regions.na.cities.*", "regions.na.cities.a.b", "mismatch"],
    ["audit.events.#", "audit.events", "match"],
    ["audit.events.#", "audit.events.users.signup", "match"],
    ["audit.events.#", "audit.users", "mismatch"],
    ["#", "anything.at.all", "match"],
    ["a.#.z", "a.z", "match"],
    ["a.#.z", "a.b.c.z", "match"],
    ["user.*", "user/signup", "mismatch"],
    ["orders.{id}", "orders.42", "match"],
    ["a.>", "a.x", "mismatch"],
  ])("topic exchange: %s vs %s -> %s", (address, routingKey, status) => {
    const destination = `/exchanges/events/${encodeURIComponent(routingKey)}`;
    expect(amqp.check(destination, topicChannel(address)).status).toBe(status);
  });

  it("matches many `#` without backtracking", () => {
    const address = `${"#.".repeat(30)}z`;
    const routingKey = Array.from({ length: 30 }, (_, i) => `t${i}`).join(".");
    const started = performance.now();
    expect(
      amqp.check(`/exchanges/events/${routingKey}`, topicChannel(address))
        .status,
    ).toBe("mismatch");
    expect(
      amqp.check(`/exchanges/events/${routingKey}.z`, topicChannel(address))
        .status,
    ).toBe("match");
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it.each([
    ["orders.*", "orders.*", "match"],
    ["orders.*", "orders.created", "mismatch"],
    ["orders.{id}", "orders.42", "match"],
  ])("direct exchange: %s vs %s -> %s", (address, routingKey, status) => {
    const channel = {
      address,
      bindings: { amqp: { exchange: { name: "orders", type: "direct" } } },
    };
    expect(amqp.check(`/exchanges/orders/${routingKey}`, channel).status).toBe(
      status,
    );
  });

  it("compares the exchange name", () => {
    expect(amqp.check("/exchanges/other/a.b", topicChannel("a.b"))).toEqual({
      status: "mismatch",
      against: "the AMQP exchange name",
      expected: "events",
      spec: { location: ".bindings.amqp.exchange.name", value: "events" },
    });
    expect(amqp.check("/exchanges/events", topicChannel("a.b"))).toEqual({
      status: "match",
    });
  });

  it("compares the queue name", () => {
    const channel = {
      address: "ignored",
      bindings: { amqp: { is: "queue", queue: { name: "my-queue" } } },
    };
    expect(amqp.check("/queues/my-queue", channel)).toEqual({
      status: "match",
    });
    expect(amqp.check("/queues/other", channel)).toMatchObject({
      status: "mismatch",
      against: "the AMQP queue name",
      expected: "my-queue",
    });
  });

  it("treats a binding without `is` as a routing-key binding", () => {
    const channel = {
      address: "a.*",
      bindings: { amqp: { exchange: { name: "events", type: "topic" } } },
    };
    expect(amqp.check("/exchanges/events/a.b", channel).status).toBe("match");
    expect(amqp.check("/exchanges/events/a.b.c", channel).status).toBe(
      "mismatch",
    );
  });

  it("does not compare an exchange destination with a queue binding", () => {
    const channel = {
      address: "a.*",
      bindings: {
        amqp: {
          is: "queue",
          queue: { name: "q" },
          exchange: { name: "events", type: "topic" },
        },
      },
    };
    expect(amqp.check("/exchanges/events/x.y.z", channel)).toEqual({
      status: "unvalidatable",
      reason:
        "the destination is an exchange but the channel's AMQP binding is `is: queue`",
      spec: { location: ".bindings.amqp.is", value: "queue" },
    });
  });

  it.each(["/queues/q", "/exchanges/events", "/exchanges/events/a.b"])(
    "says there is no AMQP binding for %s",
    (destination) => {
      expect(amqp.check(destination, { address: "a.b" })).toEqual({
        status: "unvalidatable",
        reason: "the channel has no AMQP binding to compare with",
        spec: { location: ".bindings.amqp", value: undefined },
      });
    },
  );

  it("matches an empty routing-key word against `*` on a topic exchange", () => {
    expect(
      amqp.check("/exchanges/events/orders.", topicChannel("orders.*")).status,
    ).toBe("match");
  });

  it("does not compare a queue destination with a routing-key binding", () => {
    const channel = {
      address: "a.b",
      bindings: { amqp: { queue: { name: "q" } } },
    };
    expect(amqp.check("/queues/q", channel)).toEqual({
      status: "unvalidatable",
      reason:
        "the destination is a queue but the channel's AMQP binding is `is: routingKey`",
      spec: { location: ".bindings.amqp.is", value: undefined },
    });
  });

  it.each([
    ["audit.events.users", topicChannel("audit.#")],
    ["/queues/my-queue", topicChannel("audit.#")],
    ["/exchanges/events/a.b", { address: "a.b" }],
    [
      "/exchanges/events/a.b",
      { address: null, bindings: topicChannel("x").bindings },
    ],
  ])("cannot compare %s with %j", (destination, channel) => {
    expect(amqp.check(destination, channel).status).toBe("unvalidatable");
  });
});
