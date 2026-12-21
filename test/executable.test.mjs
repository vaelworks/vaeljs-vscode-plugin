import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  getDefaultSearchDirs,
  resolveVaelBinary,
} from "../dist-test/core/executable.mjs";

function makeExecutable(dir, name) {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, "#!/bin/sh\nexit 0\n", "utf8");
  fs.chmodSync(filePath, 0o755);
  return filePath;
}

test("resolveVaelBinary honors vjsPath and vjsLitePath overrides per runtime", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vael-exec-test-"));
  try {
    const customVjs = makeExecutable(tmp, "custom-vjs");
    const customLite = makeExecutable(tmp, "custom-vjs-lite");
    const fallback = makeExecutable(tmp, "fallback-vjs");
    const profileBin = makeExecutable(tmp, "profile-vjs");

    const v8Res = resolveVaelBinary({
      runtime: "v8",
      vjsPath: customVjs,
      vjsLitePath: customLite,
      fallbackExecutablePath: fallback,
      env: { PATH: "" },
    });
    assert.equal(v8Res, customVjs);

    const liteRes = resolveVaelBinary({
      runtime: "lite",
      vjsPath: customVjs,
      vjsLitePath: customLite,
      fallbackExecutablePath: fallback,
      env: { PATH: "" },
    });
    assert.equal(liteRes, customLite);

    const profileRes = resolveVaelBinary({
      runtime: "lite",
      profileExecutablePath: profileBin,
      vjsPath: customVjs,
      vjsLitePath: customLite,
      fallbackExecutablePath: fallback,
      env: { PATH: "" },
    });
    assert.equal(profileRes, profileBin);

    const fallbackRes = resolveVaelBinary({
      runtime: "v8",
      fallbackExecutablePath: fallback,
      env: { PATH: "" },
    });
    assert.equal(fallbackRes, fallback);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("getDefaultSearchDirs includes Windows standard and VaelJS install directories", () => {
  const dirs = getDefaultSearchDirs(
    {
      VAELJS_INSTALL_DIR: "D:\\tools\\vaeljs\\bin",
      USERPROFILE: "C:\\Users\\dev",
      LOCALAPPDATA: "C:\\Users\\dev\\AppData\\Local",
      ProgramFiles: "C:\\Program Files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      ProgramData: "C:\\ProgramData",
      PATH: "C:\\Windows\\System32",
    },
    "win32",
  );

  assert.equal(dirs[0], "D:\\tools\\vaeljs\\bin");
  assert.ok(dirs.includes("C:\\Users\\dev\\AppData\\Local\\Programs\\bin"));
  assert.ok(dirs.includes("C:\\Program Files\\bin"));
  assert.ok(dirs.includes("C:\\Program Files (x86)\\bin"));
  assert.ok(dirs.includes("C:\\Program Files(86)\\bin"));
  assert.ok(dirs.includes("C:\\ProgramData\\vaeljs\\bin"));
  assert.ok(dirs.includes("C:\\Program Data\\vaeljs\\bin"));
});
