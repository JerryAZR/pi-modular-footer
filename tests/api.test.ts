import test from "node:test";
import assert from "node:assert/strict";
import * as api from "../src/api.ts";

test("public API does not export unimplemented mouse surface", () => {
  assert.equal("MODULAR_FOOTER_MOUSE" in api, false);
  assert.equal("MODULAR_FOOTER_UNHANDLED_MOUSE" in api, false);
});
