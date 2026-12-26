import test from "node:test";
import assert from "node:assert/strict";
import { sizedUrl } from "../src/photos.ts";

test("only linked photos have small copies, and the original keeps its address", () => {
  for (const url of [
    "foliq-photo://localhost/v1",
    "http://foliq-photo.localhost/v1",
  ]) {
    assert.equal(sizedUrl(url, "small"), `${url}?small`);
    assert.equal(sizedUrl(url, "medium"), `${url}?medium`);
    assert.equal(sizedUrl(url, "original"), url);
  }
  for (const url of ["blob:tauri://localhost/1", "/demo/a.jpg", "data:,"])
    assert.equal(sizedUrl(url, "small"), url);
});
