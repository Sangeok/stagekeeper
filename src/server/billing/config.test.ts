import assert from "node:assert/strict";
import { it } from "node:test";
import { productPlan, readBillingSetup } from "./config";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const complete = {
  POLAR_ACCESS_TOKEN: "polar_oat_test", POLAR_WEBHOOK_SECRET: "s".repeat(32), POLAR_SERVER: "sandbox", POLAR_OPENED_ON: "2026-12-20",
  POLAR_PRODUCT_PRO_MONTHLY: id(1), POLAR_PRODUCT_PRO_YEARLY: id(2), POLAR_PRODUCT_MAX_MONTHLY: id(3), POLAR_PRODUCT_MAX_YEARLY: id(4),
};

it("opens checkout only when all eight values are present and well formed", () => {
  const setup = readBillingSetup(complete);
  assert.equal(setup.open, true);
  assert.deepEqual(setup.open && setup.config.products, { pro: { month: id(1), year: id(2) }, max: { month: id(3), year: id(4) } });
  assert.deepEqual(readBillingSetup({}), { open: false, partial: false });
  for (const name of Object.keys(complete)) {
    assert.deepEqual(readBillingSetup({ ...complete, [name]: undefined }), { open: false, partial: true }, name);
    assert.deepEqual(readBillingSetup({ ...complete, [name]: "  " }), { open: false, partial: true }, name);
  }
});

it("stays closed on a malformed value", () => {
  for (const [name, value] of [
    ["POLAR_ACCESS_TOKEN", "sk_live_other"], ["POLAR_WEBHOOK_SECRET", "short"], ["POLAR_SERVER", "live"],
    ["POLAR_OPENED_ON", "2026-02-30"], ["POLAR_OPENED_ON", "December 20, 2026"],
    ["POLAR_PRODUCT_MAX_YEARLY", "not-a-product"], ["POLAR_PRODUCT_MAX_YEARLY", id(1)],
  ]) assert.deepEqual(readBillingSetup({ ...complete, [name]: value }), { open: false, partial: true }, `${name}=${value}`);
});

it("maps a product to its plan and interval and knows no other product", () => {
  const setup = readBillingSetup(complete);
  assert.ok(setup.open);
  assert.deepEqual(productPlan(setup.config, id(2)), { plan: "pro", interval: "year" });
  assert.deepEqual(productPlan(setup.config, id(3)), { plan: "max", interval: "month" });
  assert.equal(productPlan(setup.config, id(9)), null);
});
