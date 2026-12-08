import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_PAYMENT_SETTINGS, payInText, payOptions, readPayIn, readPaymentSettings } from "../backend/payments/in-person.ts";

test("payment apps are offered only once the shop's account is filled in", () => {
  assert.deepEqual(payOptions(DEFAULT_PAYMENT_SETTINGS).map((option) => option.id), ["cash", "card"]);
  const { value } = readPaymentSettings({ cash: true, card: true, zelle: "Pay@LaBuena.com", cashapp: "LaBuenaATX", venmo: "LaBuena-ATX" });
  assert.deepEqual(value, { cash: true, card: true, zelle: "pay@labuena.com", cashapp: "$LaBuenaATX", venmo: "@LaBuena-ATX" });
  assert.deepEqual(payOptions(value).map((option) => [option.id, option.payTo]), [["cash", null], ["card", null], ["zelle", "pay@labuena.com"], ["cashapp", "$LaBuenaATX"], ["venmo", "@LaBuena-ATX"]]);
  assert.equal(readPaymentSettings({ cash: false, card: false, zelle: "512 568 7868" }).value.zelle, "(512) 568-7868");
});

test("bad accounts and no options are refused", () => {
  const { errors } = readPaymentSettings({ cash: true, zelle: "nope", cashapp: "$1bad", venmo: "@ab" });
  assert.deepEqual(Object.keys(errors).sort(), ["cashapp", "venmo", "zelle"]);
  assert.match(readPaymentSettings({ cash: false, card: false }).errors.cash, /at least one/);
});

test("the customer's choice must be offered; blank picks the first", () => {
  const settings = { ...DEFAULT_PAYMENT_SETTINGS, venmo: "@LaBuena-ATX" };
  assert.equal(readPayIn(undefined, settings).id, "cash");
  assert.deepEqual(readPayIn("venmo", settings), { id: "venmo", label: "Venmo", payTo: "@LaBuena-ATX" });
  assert.equal(readPayIn("zelle", settings), null);
  assert.equal(payInText("venmo", "@LaBuena-ATX"), "Venmo to @LaBuena-ATX");
  assert.equal(payInText("card", null), "card");
  assert.equal(payInText(null, null), "cash or card");
});
