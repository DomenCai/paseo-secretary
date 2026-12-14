import assert from "node:assert/strict";
import test from "node:test";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { createTools } from "../server/tools.ts";
import { readMemoryIndex } from "../server/tools-files.ts";

function fixture(t) {
  const base = mkdtempSync(resolve(".tools-test-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dir = id => join(base, "secretaries", id);
  const root = join(base, "project");
  mkdirSync(dir("one"), { recursive: true });
  mkdirSync(root);
  mkdirSync(join(base, "second"));
  const model = { kind: "api", model: "m", protocol: "openai", shell: false, write: true,
    baseUrl: "https://example.invalid/?token=fake-secret" };
  const project = { id: "first", name: "First", path: root, description: "", preferences: "" };
  const secretary = { id: "one", revision: 3, model, name: "A", projects: [project], preferences: "hi" };
  const state = { secretary, apiKey: "fake-secret", proposals: [], tasks: [], messages: [] };
  const store = { dir, get: () => structuredClone(state), update: (_, fn) => fn(state) };
  const projects = [
    { projectId: "first", projectDisplayName: "First", projectRootPath: root },
    { projectId: "second", projectDisplayName: "Second", projectCustomName: "二", projectRootPath: join(base, "second") },
  ];
  const paseo = { projects: { list: async () => ({ projects }) } };
  function build(projectIds = [], input = {}) {
    const tools = createTools(store, paseo, { secretaryId: "one", requestId: "now", text: "请处理", projectIds, ...input });
    for (const tool of tools) {
      assert.equal(z.toJSONSchema(tool.input).additionalProperties, false, tool.name);
    }
    return Object.fromEntries(tools.map(tool => [tool.name,
      (args = {}, signal = new AbortController().signal) => tool.run(args, signal)]));
  }
  return { build, base, root, state, store, model, secretary, projects, paseo, memory: join(dir("one"), "memory") };
}

test("记忆工具操作当前秘书的 Markdown，支持搜索、唯一替换与删除", async t => {
  const { build, store, memory } = fixture(t);
  const tools = build();
  assert.equal(readMemoryIndex(store, "one"), "");
  const path = "logs/reading.md";
  await tools.memory_write({ path, content: "ABC\nabc" });
  await assert.rejects(tools.memory_write({ path, content: "overwrite" }));
  assert.deepEqual((await tools.memory_list()).files, [path]);
  assert.equal((await tools.memory_search({ query: "AbC" })).matches.length, 2);
  await tools.memory_edit({ path, oldText: "ABC", newText: "$&" });
  assert.equal((await tools.memory_read({ path })).content, "$&\nabc");
  await tools.memory_delete({ path });
  await assert.rejects(tools.memory_read({ path }));
  writeFileSync(join(memory, "MEMORY.md"), "manual");
  assert.equal(readMemoryIndex(store, "one"), "manual");
  const long = '"'.repeat(32000);
  await tools.memory_write({ path, content: long });
  let offset = 0, received = "";
  while (offset !== null) {
    const page = await tools.memory_read({ path, offset });
    assert.ok(JSON.stringify(page).length <= 32000);
    received += page.content;
    offset = page.nextOffset;
  }
  assert.equal(received, long);
  await assert.rejects(tools.memory_write({ path: "file.txt", content: "bad" }));
  await assert.rejects(tools.memory_read({ path: "MEMORY.md", secretaryId: "two" }));
});

test("记忆和项目不跟随目录链接、文件链接、硬链接或越界路径", async t => {
  const { base, build, memory, root, store } = fixture(t);
  const tools = build();
  await tools.memory_list();
  const outside = join(base, "outside.md");
  writeFileSync(outside, "outside");
  for (const dir of [memory, root]) {
    symlinkSync(base, join(dir, "dir"));
    symlinkSync(outside, join(dir, "MEMORY.md"));
    linkSync(outside, join(dir, "hard.md"));
  }
  assert.throws(() => readMemoryIndex(store, "one"));
  const projectId = "first";
  for (const path of ["../outside.md", outside, "dir/outside.md", "MEMORY.md", "hard.md", "..\\outside.md"]) {
    await assert.rejects(tools.memory_read({ path }));
    await assert.rejects(tools.memory_delete({ path }));
    await assert.rejects(tools.project_read({ projectId, path }));
    await assert.rejects(tools.project_edit({ projectId, path, oldText: "outside", newText: "oops" }));
  }
  await assert.rejects(tools.project_create({ projectId, path: "dir/new.md", content: "oops" }));
  await assert.rejects(tools.project_search({ projectId, prefix: "dir" }));
  assert.deepEqual((await tools.project_search({ projectId, query: "outside" })).matches, []);
  assert.deepEqual((await tools.memory_list()).files, []);
  assert.equal(readFileSync(outside, "utf8"), "outside");
});

test("拒绝根目录链接及包含秘书数据的项目", async t => {
  const { build, base, memory, secretary } = fixture(t);
  const tools = build();
  symlinkSync(base, memory);
  await assert.rejects(tools.memory_list());
  for (const path of [base, memory, join(base, "secretaries", "one")]) {
    secretary.projects[0].path = path;
    await assert.rejects(tools.project_search({ projectId: "first" }));
  }
});

test("API 工具校验本轮范围与最新权限，原生模式仅可读取明确引用的普通项目文件", async t => {
  const { build, model, secretary } = fixture(t);
  const tools = build();
  const args = { projectId: "first", path: "test/file.txt" };
  assert.equal(tools.project_shell, undefined);
  await tools.project_create({ ...args, content: "hello hello" });
  await assert.rejects(tools.project_edit({ ...args, oldText: "hello", newText: "bad" }));
  await tools.project_edit({ ...args, oldText: "hello hello", newText: "done" });
  assert.equal((await tools.project_read(args)).content, "done");
  assert.equal((await tools.project_search({ projectId: "first", query: "done" })).matches[0].path, args.path);
  await assert.rejects(build(["other"]).project_read(args));
  await assert.rejects(tools.project_read({ ...args, projectId: "other" }));
  model.write = false;
  assert.equal(build().project_create, undefined);
  await assert.rejects(tools.project_create({ ...args, path: "new", content: "bad" }));
  secretary.model = { kind: "coding", provider: "native", model: "m" };
  await assert.rejects(tools.project_read(args));
  await assert.rejects(build().project_read(args), /请先选择/);
  const native = build(["first"]);
  assert.equal((await native.project_read(args)).content, "done");
  assert.equal(native.project_create, undefined);
  assert.equal(native.project_shell, undefined);
  for (const path of [".env", "test/credentials.json", "test/key.pem", ".git/config"]) {
    await assert.rejects(native.project_read({ ...args, path }), /普通项目文件/);
  }
  await assert.rejects(native.project_search({ projectId: "first", prefix: ".git" }));
  await assert.rejects(native.project_read({ ...args, projectId: "other" }));
  assert.ok(build().memory_list);
});

test("设置工具不返回密钥及端点，禁止凭据和权限变更，只记录待确认的偏好和项目", async t => {
  const { build, state, secretary, base } = fixture(t);
  const tools = build();
  assert.doesNotMatch(JSON.stringify(await tools.settings_view()), /fake-secret|baseUrl|apiKey/);
  for (const changes of [{ apiKey: "x" }, { model: secretary.model }, { projects: [] }, { shell: true }, {}]) {
    await assert.rejects(tools.settings_propose(changes));
  }
  await assert.rejects(tools.project_propose({ action: "add", projectId: "second", path: base }));
  await assert.rejects(tools.project_propose({ action: "add", projectId: "third" }));
  await assert.rejects(tools.settings_propose({ temporaryPreferences: [{ expiresAt: 1, text: "old" }] }));
  assert.equal(state.proposals.length, 0);
  await tools.settings_propose({ archiveHours: 0, preferences: "frontend Gemini",
    temporaryPreferences: [{ expiresAt: Date.now() + 10000, text: "short term" }] });
  await tools.project_propose({ action: "add", projectId: "二" });
  await tools.project_propose({ action: "edit", projectId: "first", preferences: "pref" });
  await tools.project_propose({ action: "remove", projectId: "first" });
  assert.ok(state.proposals.every(item => item.state === "pending" && item.revision === 3));
  assert.equal(state.proposals[0].changes.archiveHours, 0);
  assert.equal(state.proposals[1].changes.projects[1].path, join(base, "second"));
  assert.equal(state.proposals[2].changes.projects[0].preferences, "pref");
  assert.deepEqual(state.proposals[3].changes.projects, []);
  assert.equal(secretary.preferences, "hi");
  assert.equal(secretary.projects.length, 1);
  await assert.rejects(tools.project_search({ projectId: "second" }));
});

test("Shell 显式启用，撤销后不可调用，沙箱阻止越界读写", async t => {
  const { build, model, base, root } = fixture(t);
  model.shell = true;
  model.write = false;
  const tools = build();
  const run = command => tools.project_shell({ projectId: "first", command });
  if (process.platform === "darwin") {
    writeFileSync(join(base, "other"), "outside");
    writeFileSync(join(root, "local"), "inside");
    symlinkSync(join(base, "other"), join(root, "link"));
    const local = await run("cat local");
    assert.equal(local.code, 0, local.output);
    assert.equal(local.output, "inside");
    assert.notEqual((await run("cat ../other")).code, 0);
    assert.notEqual((await run("cat link")).code, 0);
    assert.notEqual((await run("echo bad > local")).code, 0);
    model.write = true;
    assert.equal((await run("echo ok > local")).code, 0);
    assert.notEqual((await run("echo bad > ../other")).code, 0);
    assert.equal(readFileSync(join(base, "other"), "utf8"), "outside");
    linkSync(join(base, "other"), join(root, "hard"));
    await assert.rejects(run("cat hard"), /硬链接/);
  } else await assert.rejects(run("true"));
  model.shell = false;
  await assert.rejects(run("true"));
});

test("任务引用和显式项目取交集，不能读写其他已关联项目", async t => {
  const { build, state, secretary, projects, model } = fixture(t);
  model.shell = true;
  secretary.projects.push({ id: "second", name: "二", path: projects[1].projectRootPath, description: "", preferences: "" });
  state.tasks.push({ id: "t", version: 1, projectIds: ["first"] });
  assert.throws(() => build([], { taskId: "unknown" }), /任务不属于/);
  for (const ids of [[], ["first", "second"]]) {
    const tools = build(ids, { taskId: "t" });
    const projectId = "second";
    await tools.project_search({ projectId: "first" });
    await assert.rejects(tools.project_search({ projectId }), /授权范围/);
    await assert.rejects(tools.project_create({ projectId, path: "x", content: "bad" }), /授权范围/);
    await assert.rejects(tools.project_shell({ projectId, command: "true" }), /授权范围/);
    await assert.rejects(tools.project_propose({ action: "remove", projectId }), /授权范围/);
  }
});

test("本轮只读或任务持续只读时，项目写入和 Shell 均不可用", async t => {
  const { build, state, model } = fixture(t);
  model.shell = true;
  state.tasks.push({ id: "t", version: 1, projectIds: ["first"] });
  const original = build([], { taskId: "t" });
  state.tasks[0].readOnly = true;
  for (const tools of [build([], { text: "只查原因，不改" }), build([], { taskId: "t" })]) {
    await tools.project_search({ projectId: "first" });
    assert.equal(tools.project_create, undefined);
    assert.equal(tools.project_edit, undefined);
    assert.equal(tools.project_shell, undefined);
  }
  await assert.rejects(original.project_create({ projectId: "first", path: "x", content: "bad" }), /未授权/);
  await assert.rejects(original.project_shell({ projectId: "first", command: "true" }), /未授权/);
});

test("每次操作核对宿主项目路径，等待期间撤销权限或中止时不写文件", async t => {
  const { build, projects, state, paseo, root } = fixture(t);
  const tools = build();
  const args = { projectId: "first", path: "x", content: "bad" };
  projects[0].projectRootPath = projects[1].projectRootPath;
  await assert.rejects(tools.project_search({ projectId: "first" }), /重新关联/);
  await assert.rejects(tools.project_create(args), /重新关联/);
  projects[0].projectRootPath = root;
  const controller = new AbortController();
  paseo.projects.list = async () => { controller.abort(); return { projects }; };
  await assert.rejects(tools.project_create(args, controller.signal), { name: "AbortError" });
  paseo.projects.list = async () => { state.secretary.revision++; return { projects }; };
  await assert.rejects(tools.project_create(args), /已变更/);
  assert.throws(() => readFileSync(join(root, "x")), { code: "ENOENT" });
});

test("关联建议拒绝私有目录，无效或已过期限时偏好不进入设置视图", async t => {
  const { build, projects, secretary, base } = fixture(t);
  projects[1].projectRootPath = join(base, "secretaries");
  secretary.temporaryPreferences = [
    { text: "expired", expiresAt: 1 },
    { text: "removed", expiresAt: Date.now() + 60000, projectId: "removed" },
    { text: "active", expiresAt: Date.now() + 60000, projectId: "first" },
  ];
  const tools = build();
  await assert.rejects(tools.project_propose({ projectId: "second", action: "add" }), /私有/);
  assert.deepEqual((await tools.settings_view()).temporaryPreferences, [secretary.temporaryPreferences[2]]);
});

test("历史检索按秘书、已关联项目和本轮引用过滤，支持长消息续读和向前翻页", async t => {
  const { build, state } = fixture(t);
  state.tasks.push({ id: "t", version: 1, projectIds: ["first"] });
  state.secretary.projects.push({ id: "other" });
  const sample = { taskId: "t", role: "assistant", text: "sample" };
  state.messages.push(...Array.from({ length: 12 }, (_, i) => ({ ...sample, id: String(i) })),
    { ...sample, id: "long", text: "a".repeat(12500) + "keyword" },
    { ...sample, id: "queued", state: "queued" },
    { ...sample, id: "running", state: "running" },
    { ...sample, id: "other", taskId: undefined, projectIds: ["removed"] },
    { ...sample, id: "mixed", projectIds: ["first", "other"] },
    { ...sample, id: "global", taskId: undefined },
    { ...sample, id: "now" },
    { ...sample, id: "future" });
  const { history_search: search } = build([], { taskId: "t" });
  const { messages, before } = await search();
  assert.equal(messages[0].id, "long");
  assert.equal(messages.length, 10);
  assert.equal((await search({ before })).messages.length, 3);
  assert.equal((await search({ query: "KEYWORD" })).messages[0].content.endsWith("keyword"), true);
  const offset = (await search({ messageId: "long" })).messages[0].nextOffset;
  assert.equal((await search({ messageId: "long", offset })).messages[0].content, "a".repeat(500) + "keyword");
  assert.deepEqual((await build().history_search({ messageId: "other" })).messages, []);
  assert.deepEqual((await build(["first"]).history_search({ messageId: "global" })).messages, []);
  await assert.rejects(search({ secretaryId: "two" }));
});
