import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCoding } from "../server/coding.ts";
import { catalog } from "../server/host.ts";
import {
  assertReady, loadRecommendedMode, readiness, recommendedMode, secretaryToolPolicy,
} from "../server/readiness.ts";

const host = config => ({ config: { get: async () => ({ config }) } });

test("工具检测区分宿主、MCP、提供商和秘书工具名单", async () => {
  assert.deepEqual(await readiness(host({ mcp: { injectIntoAgents: false } }), "codex"), { issue: "host" });
  assert.deepEqual(await readiness(host({ tools: { enabled: false } }), "codex"), { issue: "host" });
  assert.deepEqual(await readiness(host({ tools: { enabled: true }, mcp: { injectIntoAgents: false } }), "codex"), {});
  assert.deepEqual(await readiness(host({ mcp: { enabled: false } }), "codex"), { issue: "mcp" });
  const config = host({
    providers: {
      codex: { paseoTools: { enabled: false } },
      claude: { paseoTools: { disabledTools: ["start_agent", "memory_search", "project_read"] } },
      custom: { extends: "pi" },
    },
  });
  assert.deepEqual(await readiness(config, "codex"), { issue: "provider" });
  assert.deepEqual(await readiness(config, "claude"), { issue: "disabled", tools: ["memory_search", "project_read"] });
  assert.deepEqual(await readiness(config, "custom"), { issue: "unsupported" });
  assert.deepEqual(await readiness(config, "new-provider"), {});
  assert.deepEqual(await readiness({}, "copilot"), { issue: "unsupported" });
  await assert.rejects(assertReady(config, "codex"), /单独关闭/);
  await assert.rejects(assertReady(config, "claude"), /memory_search、project_read/);
  await assert.rejects(assertReady(host({ tools: { enabled: false } }), "codex"), /工具与提示词 → 代理工具 → 启用工具/);
});

test("配置暂不可读时返回未知，发送前检查交给实际的注入校验", async () => {
  const offline = { config: { get: async () => { throw new Error("offline"); } } };
  assert.deepEqual(await readiness(offline, "codex"), { issue: "unknown" });
  await assert.doesNotReject(assertReady(offline, "codex"));
  assert.deepEqual(await readiness({}, "codex"), { issue: "unknown" });
});

test("推荐模式须由宿主列出，不回退到完全访问", async () => {
  const modes = [{ id: "default" }, { id: "auto" }, { id: "full-access" }, { id: "bypassPermissions" }];
  const codexModes = [...modes, { id: "auto-review", label: "Auto-review" }];
  assert.equal(recommendedMode("codex", modes), undefined);
  assert.equal(recommendedMode("codex", codexModes), "auto-review");
  assert.equal(recommendedMode("claude", modes), "auto");
  assert.equal(recommendedMode("claude-sub", modes), "auto");
  assert.equal(recommendedMode("other", modes), undefined);

  const paseo = {
    ...host({ providers: { "custom-codex": { extends: "codex" } } }),
    providers: {
      async listModes(provider) { return { modes: provider === "custom-codex" ? codexModes : modes }; },
      async listModels() { return { models: [{ id: "one", label: "One" }] }; },
    },
  };
  assert.equal(await loadRecommendedMode(paseo, "custom-codex", "/sample"), "auto-review");
  assert.equal((await catalog.models(paseo, "custom-codex")).recommendedMode, "auto-review");
  assert.equal(await loadRecommendedMode(paseo, "codex"), undefined);
  assert.equal(await loadRecommendedMode({}, "codex"), undefined);
});

test("预授权仅包含本轮注入的指定只读 Paseo MCP 工具", () => {
  const tools = [
    "memory_list", "memory_search", "project_read", "project_search", "worker_catalog", "task_delegate",
    "task_resolve", "task_inspect", "memory_write", "memory_delete", "project_shell", "settings_propose",
  ].map(name => ({ name }));
  assert.deepEqual(secretaryToolPolicy(tools), {
    preapproved: tools.slice(0, 5).map(({ name }) => ({ kind: "mcp", server: "paseo", tool: name })),
    unmatched: "ask",
  });
  assert.equal(secretaryToolPolicy([{ name: "task_delegate" }]), undefined);
});

test("新会话收到已列出的推荐模式和最小工具授权，显式模式优先", async t => {
  const dir = mkdtempSync(join(tmpdir(), "paseo-secretary-modes-"));
  const started = [];
  const store = { dir: () => dir, get: () => ({ secretary }) };
  const model = { kind: "coding", provider: "codex", model: "test-model" };
  const secretary = { id: "work", model };
  const coding = createCoding({ addHook: () => () => {} }, store);
  t.after(() => {
    coding.dispose();
    rmSync(dir, { recursive: true, force: true });
  });

  const turn = {
    secretary, input: { secretaryId: secretary.id, requestId: "req" },
    tools: [{ name: "memory_search" }, { name: "task_delegate" }],
    signal: new AbortController().signal,
    paseo: {
      providers: { listModes: async () => ({ modes: [{ id: "auto-review" }] }) },
      agents: { async create(options) { started.push(options.config); throw new Error("fixture"); } },
    },
  };
  await assert.rejects(coding.run(turn, model), /fixture/);
  assert.equal(started[0].modeId, "auto-review");
  assert.deepEqual(started[0].toolPolicy.preapproved, [{ kind: "mcp", server: "paseo", tool: "memory_search" }]);

  model.mode = "auto";
  await assert.rejects(coding.run(turn, model), /fixture/);
  assert.equal(started[1].modeId, "auto");
});
