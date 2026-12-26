import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = process.cwd();
const testDir = path.join(repoRoot, "lib", "sensitivity", "__tests__");
const testFiles = fs
  .readdirSync(testDir)
  .filter((name) => name.endsWith(".test.ts"))
  .map((name) => path.join(testDir, name).replaceAll("\\", "/"));

if (!testFiles.length) {
  console.error("No test files found.");
  process.exit(1);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "valorant-coach-tests-"));
const outDir = path.join(tmpDir, "out");
const tsconfigPath = path.join(tmpDir, "tsconfig.tests.json");

try {
  fs.writeFileSync(
    tsconfigPath,
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "commonjs",
          moduleResolution: "node",
          esModuleInterop: true,
          strict: true,
          skipLibCheck: true,
          types: ["node"],
          typeRoots: [path.join(repoRoot, "node_modules", "@types").replaceAll("\\", "/")],
          outDir: outDir.replaceAll("\\", "/"),
          baseUrl: repoRoot.replaceAll("\\", "/"),
          paths: { "@/*": ["*"] },
        },
        files: testFiles,
      },
      null,
      2,
    ),
  );

  const tscBin = path.join(repoRoot, "node_modules", "typescript", "bin", "tsc");
  const compile = spawnSync(process.execPath, [tscBin, "-p", tsconfigPath], {
    stdio: "inherit",
    cwd: repoRoot,
  });
  if (compile.status !== 0) {
    process.exit(compile.status ?? 1);
  }

  const compiledTests = testFiles.map((file) => {
    const rel = path.relative(repoRoot, file).replace(/\.ts$/, ".js");
    return path.join(outDir, rel);
  });

  const run = spawnSync(process.execPath, ["--test", ...compiledTests], {
    stdio: "inherit",
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_PATH: path.join(repoRoot, "node_modules"),
    },
  });
  process.exit(run.status ?? 1);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
