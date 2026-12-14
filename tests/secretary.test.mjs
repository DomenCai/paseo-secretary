import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { runInThisContext } from "node:vm";
import {
  PluginClientStateProvider, PluginRpcProvider, PluginTranslationProvider, PluginTranslationRuntime,
} from "@getpaseo/plugin/client/host";
import { act, createElement as h } from "react";
import { create } from "react-test-renderer";
import { changes, rpc } from "../shared/secretary.ts";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const require = createRequire(import.meta.url);

// 宿主 UI 只保留组件名和 props；SDK、React 和 Zod 使用真实依赖。
function Modal({ open, title, children }) {
  return open ? h("Modal", { title }, children) : null;
}
Modal.Content = ({ children }) => h("ModalContent", null, children);
const ui = new Proxy({ Modal }, {
  get: (target, key) => (key in target ? target[key] : typeof key === "string" && /^[A-Z]/.test(key) ? key : undefined),
});
const native = { View: "View", Text: "Text", Pressable: "Pressable", ActivityIndicator: "ActivityIndicator", Platform: { OS: "web" } };

function loadClient(hosts) {
  const filename = "dist/client.js";
  const evaluate = runInThisContext(readFileSync(filename, "utf8"), { filename });
  return evaluate((id) => (id === "react-native" ? native : id === "@getpaseo/plugin/client/ui" ? ui :
    id === "@getpaseo/plugin/client" ? { ...require(id), useHosts: () => hosts } : require(id))).default;
}

function contribute(serverId = "h", hosts = [], list = async () => ({ self: { serverId } })) {
  const added = {};
  const stop = loadClient(hosts)({
    paseo: { hosts: { list } },
    addScreen(value) {
      added.screen = value;
      return () => { added.screen = undefined; };
    },
    addSidebarHeaderItem(value) {
      added.item = value;
      return () => { added.item = undefined; };
    },
  });
  return { ...added, get item() { return added.item; }, stop, added };
}

// 模拟插件服务端：请求按共享契约校验，订阅事件由测试手动推送。
function backend() {
  const contracts = new Map(Object.values(rpc).map((c) => [c.name, c]));
  const calls = [];
  const handlers = { readiness: () => ({}) };
  const observers = new Set();
  return {
    calls,
    handlers,
    of: (name) => calls.filter((c) => c.method === rpc[name].name).map((c) => c.input),
    locales: () => calls.map((c) => c.locale),
    async invoke(method, input) {
      const contract = contracts.get(method);
      assert.ok(contract, `未知 RPC ${method}`);
      // locale 由前端统一附带，单独记录，其余字段用于断言业务请求。
      const { locale, ...parsed } = contract.input.parse(input);
      calls.push({ method, input: parsed, locale });
      const name = Object.keys(rpc).find((k) => rpc[k].name === method);
      if (!handlers[name]) throw new Error(`测试未模拟 ${method}`);
      return handlers[name](parsed);
    },
    subscribe(method, input, observer) {
      assert.equal(method, changes.name);
      changes.input.parse(input);
      observers.add(observer);
      const handle = () => observers.delete(observer);
      handle.ready = Promise.resolve();
      handle.release = async () => handle();
      return handle;
    },
    emit(secretaryId) {
      for (const o of observers) o.event({ secretaryId });
    },
  };
}

function stateSource(agents = {}) {
  return {
    subscribe: () => () => {},
    getAgent: (id) => agents[id] ?? null,
    getWorkspace: () => null,
    getProject: () => null,
    getTerminal: () => null,
    getSnapshot: () => ({ workspaces: [], agents: Object.values(agents), projects: [], terminals: [] }),
  };
}

const theme = {
  colors: {
    surface0: "#000", surface1: "#111", surface2: "#222", border: "#333", foreground: "#fff", foregroundMuted: "#999",
    accent: "#36f", accentForeground: "#fff", statusSuccess: "#0a0", statusWarning: "#fa0", statusDanger: "#f33",
  },
};
const flush = () => act(async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
});

// 模拟 Paseo 的界面语言来源，可在测试中热切换。
function language(initial = "zh-CN") {
  let current = initial;
  const listeners = new Set();
  const source = {
    getLocale: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const runtime = new PluginTranslationRuntime(source);
  return {
    runtime,
    async set(next) {
      current = next;
      await act(async () => { for (const l of listeners) l(); });
      await flush();
    },
  };
}

async function mount(be, element, agents, lang = language(), createNodeMock) {
  const wrap = (el) => h(PluginTranslationProvider, { runtime: lang.runtime },
    h(PluginRpcProvider, { invoke: be.invoke, subscribe: be.subscribe },
      h(PluginClientStateProvider, { source: stateSource(agents) }, el)));
  let view;
  await act(async () => { view = create(wrap(element), { createNodeMock }); });
  await flush();
  view.rerender = async (el) => {
    await act(async () => view.update(wrap(el)));
    await flush();
  };
  return view;
}

const output = (view) => JSON.stringify(view.toJSON());
const find = (view, label, type = "Pressable") => view.root.find((n) => n.type === type && n.props.accessibilityLabel === label);
const has = (view, label, type = "Pressable") => view.root.findAll((n) => n.type === type && n.props.accessibilityLabel === label).length > 0;
async function press(view, label) {
  await act(async () => find(view, label).props.onPress());
  await flush();
}
async function type(view, label, value) {
  await act(async () => find(view, label, "TextInput").props.onChangeText(value));
  await flush();
}

const now = Date.now();
const projects = [
  { id: "p1", name: "官网", path: "/w/site", description: "", preferences: "" },
  { id: "p2", name: "后台", path: "/w/admin", description: "", preferences: "" },
];
const secretary = (over = {}) => ({
  id: "a", revision: 1, hasKey: false, name: "Work", avatar: "", description: "公司项目",
  model: { kind: "coding", provider: "claude", model: "opus" }, projects, preferences: "",
  idleHours: 24, archiveHours: 72, maxRounds: 3, deadlock: "ask", instruction: "", ...over,
});
const task = (over) => ({
  title: "任务", request: "原话", requirements: "原话", version: 1, projectIds: ["p1"], executions: [],
  status: "running", delivery: "received", updatedAt: now, evidence: [], unread: false, history: [], ...over,
});
function detailA(over = {}) {
  return {
    secretary: secretary(),
    messages: [
      { id: "m1", at: now - 5000, role: "user", text: "官网首页改版，后台先只查原因", projectIds: ["p1", "p2"], state: "sent" },
      { id: "m2", at: now - 4000, role: "assistant", text: "已分别派发两个任务。" },
      { id: "m3", at: now - 3000, role: "event", text: "官网改版：Worker 已接收" },
      { id: "m4", at: now - 2000, role: "event", text: "后台排查：开始执行" },
    ],
    tasks: [
      task({ id: "t1", title: "后台登录排查", status: "waiting", attention: "需要确认是否允许重启测试环境" }),
      task({
        id: "t2", title: "官网首页改版", status: "completed", unread: true, result: "首页已改版", workspaceId: "ws-2",
        requirements: "首页改版并保留旧链接", version: 2, evidence: ["npm test 通过", "agent-w2 · turn-9"],
        executions: [{ agentId: "agent-w2", provider: "claude", model: "opus", role: "worker", at: now - 3000, version: 1, outcome: "完成" }],
      }),
      task({ id: "t3", title: "文档同步", status: "running" }),
    ],
    proposals: [
      { id: "pr1", summary: "以后前端优先交给 Gemini", changes: { preferences: "前端优先交给 Gemini" }, revision: 1, state: "pending" },
    ],
    busy: false, agentId: "hidden-1", hasMore: false, ...over,
  };
}
const detailB = () => ({
  secretary: secretary({ id: "b", name: "Personal", projects: [] }), messages: [], tasks: [], proposals: [], busy: false, hasMore: false,
});

function screenProps(params, extra = {}) {
  const opened = [];
  const nav = { agents: [], workspaces: [] };
  return {
    opened, nav,
    props: {
      theme, host: { id: "h", label: "本机" }, layout: { compact: false, platform: "web" }, params,
      openScreen: (input) => opened.push(input),
      navigation: {
        openAgent: (input) => nav.agents.push(input.agentId),
        openWorkspace: (input) => nav.workspaces.push(input.workspaceId),
      },
      ...extra,
    },
  };
}

test("侧栏列出多位秘书和新建入口，变更事件后刷新；注销时移除贡献", async () => {
  const c = contribute();
  await flush();
  const titles = language();
  assert.equal(titles.runtime.resolve(c.item.title), "Paseo Secretary");
  assert.equal(titles.runtime.resolve(c.screen.title), "Paseo Secretary");
  const be = backend();
  let list = [];
  be.handlers.list = () => list;
  const { props, opened } = screenProps({});
  const view = await mount(be, h(c.item.Component, { ...props, currentScreen: null }));
  await press(view, "本机 · 新建秘书");
  assert.deepEqual(opened.at(-1), { screenId: c.screen.id, params: { view: "new", host: "h" } });

  list = [
    { id: "a", name: "Work", avatar: "", revision: 1, attention: now, running: now, unread: 0 },
    { id: "b", name: "Personal", avatar: "", revision: 1, attention: 0, running: 0, unread: 0 },
  ];
  await act(async () => be.emit("a"));
  await flush();
  await view.rerender(h(c.item.Component, { ...props, currentScreen: { screenId: c.screen.id, params: { id: "a" } } }));
  assert.equal(find(view, "本机 · Work").props.accessibilityState.selected, true);
  assert.ok(output(view).includes(theme.colors.statusWarning));
  await press(view, "本机 · Personal");
  assert.deepEqual(opened.at(-1), { screenId: c.screen.id, params: { id: "b", host: "h" } });

  await act(async () => view.unmount());
  await c.stop();
  assert.equal(c.added.screen, undefined);
  assert.equal(c.added.item, undefined);
});

test("新建秘书只填名称和模型，其余使用默认值；API 模式空密钥不发送，可从 PI 导入", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.providers = () => [{ id: "claude", label: "Claude" }];
  be.handlers.models = () => ({ models: [{ id: "opus", label: "Opus", thinking: [] }], modes: [] });
  be.handlers.save = ({ settings }) => ({ ...settings, id: "new-1", revision: 1, hasKey: false });
  const s = screenProps({ view: "new" });
  const view = await mount(be, h(c.screen.Component, s.props));

  assert.equal(find(view, "创建秘书").props.disabled, true);
  await type(view, "名称", "Work");
  await press(view, "Provider");
  await press(view, "Claude");
  await press(view, "模型");
  await press(view, "Opus");
  await press(view, "创建秘书");
  const [first] = be.of("save");
  assert.deepEqual(first, {
    settings: {
      name: "Work", avatar: "", description: "", model: { kind: "coding", provider: "claude", model: "opus" },
      projects: [], preferences: "", idleHours: 24, archiveHours: 72, maxRounds: 3, deadlock: "ask", instruction: "",
    },
  });
  assert.deepEqual(s.opened.at(-1), { screenId: c.screen.id, params: { id: "new-1", host: "h" } });

  // API 模式：本机地址可不填密钥，空密钥不发送；默认禁写、禁 Shell。
  await act(async () => view.unmount());
  const s2 = screenProps({ view: "new" });
  const view2 = await mount(be, h(c.screen.Component, s2.props));
  await type(view2, "名称", "Personal");
  await press(view2, "独立 API");
  await type(view2, "Base URL", "http://localhost:11434/v1");
  await type(view2, "模型 ID", "gpt-x");
  await press(view2, "创建秘书");
  const second = be.of("save")[1];
  assert.deepEqual(second.settings.model, { kind: "api", protocol: "openai", baseUrl: "http://localhost:11434/v1", model: "gpt-x", shell: false, write: false });
  assert.equal("apiKey" in second, false);
  assert.equal("piProvider" in second, false);

  // 远程 API 必须 HTTPS 且有密钥。
  await type(view2, "Base URL", "http://api.example.com/v1");
  assert.equal(find(view2, "创建秘书").props.disabled, true);
  assert.ok(output(view2).includes("远程 API 必须使用 HTTPS"));
  await type(view2, "Base URL", "https://api.example.com/v1");
  assert.equal(find(view2, "创建秘书").props.disabled, true);
  assert.ok(output(view2).includes("远程 API 需要 API Key"));
  await type(view2, "API Key", "sk-test");
  await press(view2, "创建秘书");
  assert.equal(be.of("save")[2].apiKey, "sk-test");

  // 从 PI 导入：填入模型来源，只发 piProvider，不在前端出现密钥。
  be.handlers.piModels = () => [{ kind: "api", protocol: "anthropic", baseUrl: "https://pi.example.com", model: "sonnet", shell: true, write: true, provider: "pi-anthropic", label: "PI Sonnet" }];
  await press(view2, "从 PI 导入");
  await press(view2, "PI Sonnet");
  assert.equal(find(view2, "Base URL", "TextInput").props.value, "https://pi.example.com");
  await press(view2, "创建秘书");
  const third = be.of("save")[3];
  assert.deepEqual(third.settings.model, { kind: "api", protocol: "anthropic", baseUrl: "https://pi.example.com", model: "sonnet", shell: false, write: false });
  assert.equal(third.piProvider, "pi-anthropic");
  assert.equal("apiKey" in third, false);
  await act(async () => view2.unmount());
  await c.stop();
});

test("Web 端粘贴图片等文件作为附件，纯文本粘贴不拦截", async (t) => {
  const c = contribute();
  const be = backend();
  be.handlers.detail = () => detailA();
  const s = screenProps({ id: "a" });
  const listeners = {};
  const textarea = { addEventListener: (type, fn) => { listeners[type] = fn; }, removeEventListener: (type) => { delete listeners[type]; } };
  globalThis.FileReader = class {
    readAsDataURL(file) {
      this.result = `data:${file.type};base64,${file.data}`;
      this.onload();
    }
  };
  globalThis.document = { createElement: () => ({}) };
  t.after(() => { delete globalThis.FileReader; delete globalThis.document; });
  const view = await mount(be, h(c.screen.Component, s.props), {}, language(), (el) => (el.type === "TextInput" ? textarea : null));
  let prevented = 0;
  const paste = async (files) => {
    await act(async () => listeners.paste({ clipboardData: { files }, preventDefault: () => prevented++ }));
    await flush();
  };
  await paste([]);
  assert.equal(prevented, 0, "纯文本粘贴交给输入框默认处理");
  await paste([{ name: "image.png", type: "image/png", size: 3, data: "iVBO" }]);
  assert.equal(prevented, 1);
  assert.ok(output(view).includes("image.png"));
  await act(async () => view.unmount());
  assert.equal(listeners.paste, undefined, "卸载时移除监听");
});

test("聊天展示状态胶囊并隐藏内部事件；引用项目/任务与附件；发送失败不自动重试，手动重发沿用请求编号", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.detail = ({ secretaryId }) => (secretaryId === "a" ? detailA() : detailB());
  const s = screenProps({ id: "a" });
  const view = await mount(be, h(c.screen.Component, s.props), { "hidden-1": { id: "hidden-1", attentionReason: "permission" } });
  const text = output(view);
  for (const expected of ["Work", "待处理 3", "已完成 1", "运行中 1", "已分别派发两个任务。", "@官网", "@后台"]) {
    assert.ok(text.includes(expected), `页面应包含 ${expected}`);
  }
  assert.doesNotMatch(text, /Worker 已接收|后台排查：开始执行/, "主对话隐藏内部调度事件");

  // 隐藏会话等待审批时才出现原生入口。
  await press(view, "打开会话");
  assert.deepEqual(s.nav.agents, ["hidden-1"]);

  await type(view, "消息", "查一下 ");
  await type(view, "消息", "查一下 @");
  assert.equal(find(view, "消息", "TextInput").props.value, "查一下 ");
  await press(view, "官网");
  await type(view, "消息", "查一下 #");
  await press(view, "后台登录排查");

  await type(view, "消息", "查一下 @");
  await press(view, "后台");
  assert.ok(output(view).includes("与引用的项目不一致"));
  assert.equal(find(view, "发送").props.disabled, true);
  await press(view, "移除 @后台");

  // 附件：Web 端通过浏览器文件框读取为 base64；超量或超大时读取前就拒绝。
  let reads = 0;
  let picked = [];
  globalThis.FileReader = class {
    readAsDataURL(file) {
      reads++;
      this.result = `data:${file.type};base64,${file.data}`;
      this.onload();
    }
  };
  globalThis.document = {
    createElement: () => {
      const input = { files: picked, click: () => input.onchange() };
      return input;
    },
  };
  const small = { name: "日志.txt", type: "text/plain", size: 2, data: "aGk=" };
  try {
    await view.rerender(h(c.screen.Component, s.props));
    picked = Array.from({ length: 6 }, () => small);
    await press(view, "附件");
    assert.ok(output(view).includes("最多还能添加 5 个附件"));
    picked = [{ name: "大文件.bin", type: "application/octet-stream", size: 50_000_000 }];
    await press(view, "附件");
    assert.ok(output(view).includes("大文件.bin 超过 6 MB"));
    assert.equal(reads, 0, "超限文件不读取内容");
    picked = [small];
    await press(view, "附件");
    assert.equal(reads, 1);
  } finally {
    delete globalThis.FileReader;
    delete globalThis.document;
  }
  const chips = output(view);
  assert.ok(chips.includes("@官网") && chips.includes("后台登录排查") && chips.includes("日志.txt"));

  be.handlers.send = () => Promise.reject(new Error("连接中断"));
  await press(view, "发送");
  await flush();
  assert.equal(be.of("send").length, 1, "失败后不自动重发");
  assert.ok(output(view).includes("发送失败：连接中断"));
  assert.equal(find(view, "消息", "TextInput").props.value, "查一下 ");

  // 回执迟到期间用户继续输入：回执只清掉已提交的部分。
  let receipt;
  be.handlers.send = () => new Promise((r) => { receipt = r; });
  await act(async () => { find(view, "发送").props.onPress(); });
  await flush();
  await type(view, "消息", "查一下 再补一句");
  await act(async () => receipt({ ok: true }));
  await flush();
  const [failed, sent] = be.of("send");
  assert.equal(sent.requestId, failed.requestId, "内容未改时手动重发沿用同一请求编号");
  assert.deepEqual(
    { secretaryId: sent.secretaryId, text: sent.text, projectIds: sent.projectIds, taskId: sent.taskId, attachments: sent.attachments },
    { secretaryId: "a", text: "查一下 ", projectIds: ["p1"], taskId: "t1", attachments: [{ name: "日志.txt", mime: "text/plain", base64: "aGk=" }] },
  );
  assert.equal(find(view, "消息", "TextInput").props.value, "再补一句");
  assert.ok(!output(view).includes("日志.txt"), "发送成功后清空已提交的附件");

  be.handlers.send = () => ({ ok: true });
  await type(view, "消息", "第二条");
  await press(view, "发送");
  assert.notEqual(be.of("send")[2].requestId, sent.requestId);
  await act(async () => view.unmount());
  await c.stop();
});

test("任务面板：新成果展开即已读，跳转原生 Worker 和工作区，请求停止，确认配置建议；只刷新当前秘书", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.detail = ({ secretaryId }) => (secretaryId === "a" ? detailA() : detailB());
  be.handlers.task = () => ({ ok: true });
  be.handlers.decide = () => ({ ok: true });
  const s = screenProps({ id: "a" });
  const view = await mount(be, h(c.screen.Component, s.props));

  await press(view, "全部任务");
  const panel = output(view);
  for (const expected of ["待决定", "以后前端优先交给 Gemini", "工作偏好：前端优先交给 Gemini", "需要确认是否允许重启测试环境", "已完成"]) {
    assert.ok(panel.includes(expected), `面板应包含 ${expected}`);
  }

  await press(view, "官网首页改版");
  assert.deepEqual(be.of("task").at(-1), { secretaryId: "a", taskId: "t2", action: "read" });
  await press(view, "展开需求与日志");
  const expanded = output(view);
  for (const expected of ["最新要求 · 第 2 版", "首页改版并保留旧链接", "· npm test 通过", "Claude","执行","opus", "基于第 1 版要求（已过时）"]) {
    assert.ok(expanded.includes(expected), `详情应包含 ${expected}`);
  }
  assert.ok(!expanded.includes("1970") && !expanded.includes("agent-w2 · turn-9"), "版本号不当时间、机器证据默认收起");
  await press(view, "展开原始记录");
  assert.ok(output(view).includes("回合 agent-w2 · turn-9") && output(view).includes("会话 agent-w2"));
  await press(view, "打开会话");
  await press(view, "打开工作区");
  assert.deepEqual(s.nav.agents, ["agent-w2"]);
  assert.deepEqual(s.nav.workspaces, ["ws-2"]);

  await press(view, "返回");
  await press(view, "后台登录排查");
  await press(view, "核对状态");
  assert.deepEqual(be.of("task").at(-1), { secretaryId: "a", taskId: "t1", action: "reconcile" });

  await press(view, "返回");
  await press(view, "文档同步");
  await press(view, "停止");
  assert.deepEqual(be.of("task").at(-1), { secretaryId: "a", taskId: "t3", action: "stop" });

  await press(view, "采用");
  assert.deepEqual(be.of("decide"), [{ secretaryId: "a", proposalId: "pr1", action: "accept" }]);

  const before = be.of("detail").length;
  await act(async () => be.emit("b"));
  await flush();
  assert.equal(be.of("detail").length, before, "其他秘书的变更不刷新当前页面");
  await act(async () => be.emit("a"));
  await flush();
  assert.equal(be.of("detail").length, before + 1);
  await act(async () => view.unmount());
  await c.stop();
});

test("切换秘书时清空草稿和引用，丢弃上一位秘书的迟到响应", async () => {
  const c = contribute();
  const be = backend();
  let late;
  be.handlers.detail = ({ secretaryId }) => (secretaryId === "a" ? detailA() : detailB());
  const s = screenProps({ id: "a" });
  const view = await mount(be, h(c.screen.Component, s.props));
  await type(view, "消息", "只给 Work 的草稿 ");
  await type(view, "消息", "只给 Work 的草稿 @");
  await press(view, "官网");

  be.handlers.detail = ({ secretaryId }) => (secretaryId === "a" ? new Promise((r) => { late = r; }) : detailB());
  await act(async () => be.emit("a"));
  await view.rerender(h(c.screen.Component, { ...s.props, params: { id: "b" } }));
  await act(async () => late(detailA({ secretary: secretary({ name: "Work（迟到）" }) })));
  await flush();

  const text = output(view);
  assert.ok(text.includes("Personal"));
  assert.ok(!text.includes("Work（迟到）") && !text.includes("@官网"));
  assert.equal(find(view, "消息", "TextInput").props.value, "");
  await act(async () => view.unmount());
  await c.stop();
});

test("设置：项目多选与新增、限时偏好、密钥只写不回显，保存带 revision；他处更新时提示载入", async () => {
  const c = contribute();
  const be = backend();
  const base = secretary({
    revision: 7, hasKey: true,
    model: { kind: "api", protocol: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-x", shell: false, write: false },
    temporaryPreferences: [{ text: "这周先少用 Claude", expiresAt: now + 86_400_000 }],
  });
  let current = base;
  be.handlers.detail = () => ({ ...detailA(), secretary: current });
  be.handlers.projects = () => [...projects.map(({ id, name, path }) => ({ id, name, path })), { id: "p3", name: "文档站", path: "/w/docs" }];
  be.handlers.addProject = ({ path }) => ({ id: "p4", name: "新项目", path });
  be.handlers.save = ({ settings }) => ({ ...settings, id: "a", revision: 8, hasKey: true });
  const s = screenProps({ id: "a", view: "settings" });
  const view = await mount(be, h(c.screen.Component, s.props));

  const key = find(view, "API Key", "TextInput");
  assert.equal(key.props.value, "");
  assert.equal(key.props.secureTextEntry, true);
  assert.ok(output(view).includes("密钥已保存且不会回显；地址和协议不变时留空即可沿用"));
  assert.ok(output(view).includes("这周先少用 Claude"));
  assert.equal(find(view, "允许修改文件", "Pressable").props.accessibilityState.checked, false);
  assert.equal(find(view, "允许执行 Shell 命令", "Pressable").props.accessibilityState.checked, false);

  await press(view, "文档站");
  await type(view, "本地项目目录", "/w/new");
  await press(view, "添加");
  assert.deepEqual(be.of("addProject"), [{ path: "/w/new" }]);
  await press(view, "删除限时偏好 这周先少用 Claude");
  await type(view, "空闲后开启新会话（小时）", "0");
  await press(view, "保存设置");

  const [saved] = be.of("save");
  assert.equal(saved.id, "a");
  assert.equal(saved.revision, 7);
  assert.equal("apiKey" in saved, false, "密钥留空时不发送");
  assert.deepEqual(saved.settings.projects.map((p) => p.id), ["p1", "p2", "p3", "p4"]);
  assert.deepEqual(saved.settings.temporaryPreferences, []);
  assert.equal(saved.settings.idleHours, 0);
  assert.equal(saved.settings.archiveHours, 72);
  assert.ok(output(view).includes("已保存"));

  // 没有未保存修改时直接跟随最新设置。
  current = { ...base, revision: 9, preferences: "聊天中更新" };
  await act(async () => be.emit("a"));
  await flush();
  assert.equal(find(view, "工作偏好", "TextInput").props.value, "聊天中更新");
  assert.ok(!output(view).includes("设置已在别处更新"));

  // 有未保存修改时提示载入，禁止直接覆盖；也可以放弃修改。
  await type(view, "说明", "本地草稿");
  current = { ...base, revision: 10, preferences: "又一次更新" };
  await act(async () => be.emit("a"));
  await flush();
  assert.ok(output(view).includes("设置已在别处更新"));
  assert.equal(find(view, "保存设置").props.disabled, true);
  await press(view, "载入最新");
  assert.equal(find(view, "工作偏好", "TextInput").props.value, "又一次更新");
  await type(view, "说明", "再写一点");
  await press(view, "放弃修改");
  assert.equal(find(view, "说明", "TextInput").props.value, "公司项目");
  await act(async () => view.unmount());
  await c.stop();
});

test("任务面板只有已处理的配置建议时不空白；撤销仅在 revision 相符时可用；停止中可核对", async () => {
  const c = contribute();
  const be = backend();
  const proposal = (id, state, revision) => ({ id, summary: `建议 ${id}`, changes: { maxRounds: 5 }, revision, state });
  be.handlers.detail = () => ({
    ...detailB(),
    secretary: secretary({ id: "b", name: "Personal", revision: 5 }),
    proposals: [proposal("x1", "rejected", 2), proposal("x2", "undone", 3), proposal("x3", "accepted", 4), proposal("x4", "accepted", 5)],
  });
  const s = screenProps({ id: "b" });
  const view = await mount(be, h(c.screen.Component, s.props));
  await press(view, "全部任务");
  assert.ok(output(view).includes("暂无任务"));
  await press(view, "展开历史配置变更");
  const text = output(view);
  for (const expected of ["建议 x1", "已拒绝", "建议 x2", "已撤销", "讨论轮次上限：5", "无法直接撤销"]) {
    assert.ok(text.includes(expected), `面板应包含 ${expected}`);
  }
  assert.equal(view.root.findAll((n) => n.type === "Pressable" && n.props.accessibilityLabel === "撤销").length, 1, "只有 revision 相符的建议可撤销");
  await act(async () => view.unmount());

  be.handlers.detail = () => ({ ...detailA(), tasks: [task({ id: "t9", title: "停止中的任务", status: "stopping" })], proposals: [] });
  const view2 = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props));
  await press(view2, "全部任务");
  await press(view2, "停止中的任务");
  assert.ok(has(view2, "核对状态"));
  assert.ok(!has(view2, "停止"));
  await act(async () => view2.unmount());
  await c.stop();
});

test("秘书原生审批入口以 detail.pendingApproval 为准，不依赖客户端能查到隐藏会话", async () => {
  const c = contribute();
  const be = backend();
  let pending = true;
  be.handlers.detail = () => ({ ...detailA(), pendingApproval: pending });
  const s = screenProps({ id: "a" });
  const view = await mount(be, h(c.screen.Component, s.props), {});
  await press(view, "打开会话");
  assert.deepEqual(s.nav.agents, ["hidden-1"]);
  pending = false;
  await act(async () => be.emit("a"));
  await flush();
  assert.ok(!has(view, "打开会话"));
  await act(async () => view.unmount());
  await c.stop();
});

test("独立 API：支持 OpenAI Responses；换地址或协议后旧密钥不沿用；改动 PI 导入的模型需重新提供密钥", async () => {
  const c = contribute();
  const be = backend();
  const base = secretary({
    revision: 3, hasKey: true,
    model: { kind: "api", protocol: "openai", baseUrl: "https://api.example.com/v1", model: "gpt-x", shell: false, write: false },
  });
  be.handlers.detail = () => ({ ...detailB(), secretary: base });
  be.handlers.projects = () => [];
  be.handlers.save = ({ settings }) => ({ ...settings, id: "a", revision: 4, hasKey: true });
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a", view: "settings" }).props));

  await press(view, "OpenAI Responses");
  assert.ok(output(view).includes("地址或协议已变更，原密钥不会沿用"));
  assert.ok(output(view).includes("远程 API 需要 API Key"));
  assert.equal(find(view, "保存设置").props.disabled, true);
  await press(view, "OpenAI Chat Completions");
  assert.ok(output(view).includes("密钥已保存且不会回显；地址和协议不变时留空即可沿用"));
  await press(view, "OpenAI Responses");
  await type(view, "API Key", "sk-new");
  await press(view, "保存设置");
  const [saved] = be.of("save");
  assert.equal(saved.settings.model.protocol, "openai-responses");
  assert.equal(saved.apiKey, "sk-new");

  await type(view, "Base URL", "https://api.example.com/v1?debug=1");
  assert.ok(output(view).includes("Base URL 不能包含账号密码、查询参数或片段"));

  be.handlers.piModels = () => [{ kind: "api", protocol: "openai-responses", baseUrl: "https://pi.example.com/v1", model: "gpt-pi", shell: false, write: false, provider: "pi-openai", label: "PI GPT" }];
  await press(view, "从 PI 导入");
  assert.ok(output(view).includes("OpenAI Responses"), "PI 导入列表显示协议");
  await press(view, "PI GPT");
  assert.ok(output(view).includes("保存时将从 PI（pi-openai）导入密钥"));
  await type(view, "模型 ID", "gpt-other");
  assert.ok(!output(view).includes("从 PI（pi-openai）导入密钥"), "改了模型 ID 后不再沿用 PI 密钥");
  assert.equal(find(view, "保存设置").props.disabled, true);
  await act(async () => view.unmount());
  await c.stop();
});

test("任务：等待中可继续、核对或取消；已结束需写明修改才重新处理；过期或改模型的建议不能直接确认；操作防连点", async () => {
  const c = contribute();
  const be = backend();
  let release;
  be.handlers.task = () => new Promise((r) => { release = r; });
  be.handlers.decide = () => ({ ok: true });
  be.handlers.detail = () => ({
    ...detailA(),
    secretary: secretary({ revision: 4 }),
    tasks: [
      task({ id: "w1", title: "重启后待核对", status: "waiting", delivery: "unknown", attention: "服务已重启，请核对执行现场后决定是否继续。" }),
      task({ id: "d1", title: "已完成的任务", status: "completed", result: "完成" }),
    ],
    proposals: [
      { id: "old", summary: "旧建议", changes: { maxRounds: 4 }, revision: 3, state: "pending" },
      { id: "mdl", summary: "换模型", changes: { model: { kind: "coding", provider: "claude", model: "sonnet" } }, revision: 4, state: "pending" },
    ],
  });
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props));
  await press(view, "全部任务");
  const panel = output(view);
  assert.ok(panel.includes("设置在此之后已更新"));
  assert.ok(panel.includes("模型与工具权限请在设置页修改"));
  const actions = view.root.findAll((n) => n.type === "Pressable" && n.props.accessibilityLabel === "采用");
  assert.ok(actions.length >= 2);
  assert.ok(actions.every((button) => button.props.disabled));

  await press(view, "重启后待核对");
  assert.ok(has(view, "继续处理") && has(view, "核对状态") && has(view, "取消任务"));
  assert.ok(!has(view, "停止"));
  // 快速连点只发一次。
  await act(async () => {
    find(view, "继续处理").props.onPress();
    find(view, "继续处理").props.onPress();
    find(view, "核对状态").props.onPress();
  });
  await flush();
  assert.deepEqual(be.of("task"), [{ secretaryId: "a", taskId: "w1", action: "continue" }]);
  await act(async () => release({ ok: true }));
  await flush();

  be.handlers.task = () => ({ ok: true });
  await press(view, "返回");
  await press(view, "已完成");
  await press(view, "已完成的任务");
  await press(view, "展开更多操作");
  assert.equal(find(view, "重新处理").props.disabled, true, "已结束任务需写明修改");
  await type(view, "继续或重做的补充说明", "按评审意见改标题");
  await press(view, "重新处理");
  assert.deepEqual(be.of("task").at(-1), { secretaryId: "a", taskId: "d1", action: "continue", text: "按评审意见改标题" });
  await act(async () => view.unmount());
  await c.stop();
});

test("发送框：引用冲突提前提示；可引用已归档任务；窄屏回车换行、宽屏回车发送；连点只发一次", async () => {
  const c = contribute();
  const be = backend();
  let sends = 0;
  be.handlers.send = () => { sends++; return { ok: true }; };
  be.handlers.detail = () => ({
    ...detailA(),
    tasks: [...detailA().tasks, task({ id: "z1", title: "归档的旧任务", status: "completed", archivedAt: now })],
  });
  const s = screenProps({ id: "a" });
  const view = await mount(be, h(c.screen.Component, s.props));

  await type(view, "消息", "看下 ");
  await type(view, "消息", "看下 @");
  await press(view, "后台");
  await press(view, "关联任务");
  assert.ok(output(view).includes("已归档 · 官网"));
  await press(view, "后台登录排查");
  assert.ok(output(view).includes("与引用的项目不一致"));
  assert.equal(find(view, "发送").props.disabled, true);
  await press(view, "移除 @后台");
  assert.equal(find(view, "发送").props.disabled, false);

  const enter = (key = "Enter") => ({ nativeEvent: { key }, preventDefault() {} });
  await act(async () => {
    find(view, "消息", "TextInput").props.onKeyPress(enter());
    find(view, "消息", "TextInput").props.onKeyPress(enter());
  });
  await flush();
  assert.equal(sends, 1, "宽屏回车发送，连按只发一次");

  await view.rerender(h(c.screen.Component, { ...s.props, layout: { compact: true, platform: "web" } }));
  await type(view, "消息", "手机上换行");
  await act(async () => find(view, "消息", "TextInput").props.onKeyPress(enter()));
  await flush();
  assert.equal(sends, 1, "窄屏回车不发送");
  await act(async () => view.unmount());
  await c.stop();
});

test("设置页可确认和撤销聊天中的配置变更；空项目时对话页给出关联入口", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.detail = () => ({
    ...detailB(),
    secretary: secretary({ id: "b", name: "Personal", projects: [], revision: 6 }),
    proposals: [{ id: "u1", summary: "以后少用 Claude", changes: { preferences: "少用 Claude" }, revision: 6, state: "accepted" }],
  });
  be.handlers.projects = () => [];
  be.handlers.decide = () => ({ ok: true });
  const chat = screenProps({ id: "b" });
  const view = await mount(be, h(c.screen.Component, chat.props));
  assert.ok(output(view).includes("尚未关联项目"));
  await press(view, "去关联项目");
  assert.deepEqual(chat.opened.at(-1).params, { id: "b", view: "settings", host: "h" });
  await act(async () => view.unmount());

  const view2 = await mount(be, h(c.screen.Component, screenProps({ id: "b", view: "settings" }).props));
  assert.ok(output(view2).includes("聊天中的配置变更"));
  await press(view2, "撤销");
  assert.deepEqual(be.of("decide"), [{ secretaryId: "b", proposalId: "u1", action: "undo" }]);
  await act(async () => view2.unmount());
  await c.stop();
});

test("pi 原生 Provider 无法作为原生秘书：明确提示、禁止保存并引导改用独立 API；已存 pi 可切换", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.providers = () => [{ id: "claude", label: "claude" }, { id: "pi", label: "pi" }];
  be.handlers.models = ({ provider }) => {
    assert.notEqual(provider, "pi", "选择 pi 时不读取原生模型");
    return { models: [{ id: "opus", label: "Opus", thinking: [] }], modes: [] };
  };
  be.handlers.save = ({ settings }) => ({ ...settings, id: "a", revision: 2, hasKey: false });
  const view = await mount(be, h(c.screen.Component, screenProps({ view: "new" }).props));
  await type(view, "名称", "Work");
  await press(view, "Provider");
  assert.ok(has(view, "pi（仅可作 Worker）"), "pi 仍在列表中");
  await press(view, "pi（仅可作 Worker）");
  assert.ok(output(view).includes("无法作为原生秘书"));
  assert.equal(find(view, "创建秘书").props.disabled, true);
  await press(view, "改用独立 API");
  assert.ok(has(view, "从 PI 导入"));
  await act(async () => view.unmount());

  // 已保存为 pi 的秘书：提示并禁止保存，改选其他 Provider 后可保存。
  be.handlers.detail = () => ({ ...detailB(), secretary: secretary({ id: "a", model: { kind: "coding", provider: "pi", model: "x" } }) });
  be.handlers.projects = () => [];
  const view2 = await mount(be, h(c.screen.Component, screenProps({ id: "a", view: "settings" }).props));
  assert.ok(output(view2).includes("无法作为原生秘书"));
  await type(view2, "说明", "改说明");
  assert.equal(find(view2, "保存设置").props.disabled, true);
  await press(view2, "Provider");
  await press(view2, "claude");
  await press(view2, "模型");
  await press(view2, "Opus");
  await press(view2, "保存设置");
  assert.deepEqual(be.of("save")[0].settings.model, { kind: "coding", provider: "claude", model: "opus" });
  await act(async () => view2.unmount());
  await c.stop();
});

test("隐藏会话在客户端状态里查不到时不崩溃，也不显示审批入口", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.detail = () => ({ ...detailA(), pendingApproval: false });
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props), {});
  assert.ok(output(view).includes("已分别派发两个任务。"));
  assert.ok(!has(view, "打开会话"));
  await act(async () => view.unmount());
  await c.stop();
});

test("界面语言：中文（含 zh-TW）显示中文，其他语言回落英文；每个 RPC 都带当前 locale", async () => {
  const c = contribute();
  for (const [locale, expected, absent] of [
    ["zh-TW", ["待处理 2", "已完成 1", "运行中 1", "交代给Work…（@ 指定项目，# 补充任务）"], "Needs attention"],
    ["en-US", ["Needs attention 2", "Completed 1", "Running 1", "Tell Work what to do… (@ project, # task)"], "待处理"],
    ["fr-FR", ["Needs attention 2", "Running 1"], "待处理"],
  ]) {
    const be = backend();
    be.handlers.detail = () => detailA();
    const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props), undefined, language(locale));
    const text = output(view);
    for (const e of expected) assert.ok(text.includes(e), `${locale} 应包含 ${e}`);
    assert.ok(!text.includes(absent), `${locale} 不应出现 ${absent}`);
    assert.ok(text.includes("官网首页改版，后台先只查原因"), "用户内容原样显示");
    assert.ok(be.locales().length > 0 && be.locales().every((l) => l === locale));
    await act(async () => view.unmount());
  }

  const be = backend();
  be.handlers.list = () => [];
  const opened = [];
  const view = await mount(be, h(c.item.Component, { ...screenProps({}).props, currentScreen: null, openScreen: (i) => opened.push(i) }), undefined, language("en"));
  assert.ok(has(view, "本机 · New secretary"));
  await act(async () => view.unmount());
  await c.stop();
});

test("切换 Paseo 语言即时生效：不重建页面、保留草稿，并用新 locale 重新读取详情", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.detail = ({ before }) => before
    ? detailA({ messages: [{ id: "old", role: "error", text: "旧语言错误", at: now - 8000 }] })
    : detailA({ hasMore: true });
  const lang = language("zh-CN");
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props), undefined, lang);
  await press(view, "加载更早的消息");
  assert.ok(output(view).includes("旧语言错误"));
  await type(view, "消息", "还没发出的草稿");
  const before = be.of("detail").length;

  await lang.set("en");
  const text = output(view);
  assert.ok(!text.includes("旧语言错误"));
  assert.ok(text.includes("Needs attention 2") && !text.includes("待处理"));
  assert.equal(find(view, "Message", "TextInput").props.value, "还没发出的草稿", "切换语言不清空草稿");
  assert.ok(be.of("detail").length > before, "切换语言后重新读取详情");
  assert.equal(be.calls.at(-1).locale, "en");

  be.handlers.send = () => ({ ok: true });
  await press(view, "Send");
  assert.equal(be.calls.find((x) => x.method === rpc.send.name).locale, "en");

  await lang.set("zh-CN");
  assert.ok(output(view).includes("待处理 2"));
  await act(async () => view.unmount());
  await c.stop();
});

test("英文界面覆盖新建、设置、任务和校验文案", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.list = () => [];
  be.handlers.providers = () => [{ id: "pi", label: "pi" }];
  const view = await mount(be, h(c.screen.Component, screenProps({}).props), undefined, language("en"));
  const create = output(view);
  assert.ok(create.includes("Meet your first secretary") && create.includes("Projects (optional)"));
  await press(view, "Provider");
  await press(view, "pi (Worker only)");
  assert.ok(output(view).includes("doesn't expose tools to native secretaries"));
  await press(view, "Standalone API");
  await type(view, "Name", "Work");
  await type(view, "Base URL", "http://api.example.com");
  await type(view, "Model ID", "m");
  assert.ok(output(view).includes("Remote APIs require HTTPS"));
  await act(async () => view.unmount());

  be.handlers.detail = () => detailA();
  be.handlers.projects = () => [];
  const settings = await mount(be, h(c.screen.Component, screenProps({ id: "a", view: "settings" }).props), undefined, language("en"));
  const text = output(settings);
  for (const e of ["Work · Settings", "Basics", "Sessions & archiving", "Auto-archive (hours)", "Save settings", "Ask me"]) {
    assert.ok(text.includes(e), `设置页应包含 ${e}`);
  }
  await act(async () => settings.unmount());

  be.handlers.task = () => ({ ok: true });
  const chat = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props), undefined, language("en"));
  await press(chat, "All tasks");
  await press(chat, "官网首页改版");
  await press(chat, "Expand Requirements & logs");
  const panel = output(chat);
  for (const e of ["Requirements · v2", "Claude","Worker","opus", "Based on v1 (outdated)", "Work preferences: 前端优先交给 Gemini", "Apply"]) {
    assert.ok(panel.includes(e), `任务面板应包含 ${e}`);
  }
  await act(async () => chat.unmount());
  await c.stop();
});

test("任务面板打开时仍可从消息定位到归档任务", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.detail = () => detailA({
    tasks: [task({ id: "t", title: "旧任务", status: "completed", stage: "completed", archivedAt: now, result: "核对完毕" })],
    messages: [{ id: "m", at: now, role: "assistant", taskId: "t", text: "已完成" }],
  });
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props));
  await press(view, "全部任务");
  assert.ok(!output(view).includes("核对完毕"));
  await press(view, "旧任务");
  assert.ok(output(view).includes("核对完毕"));
  await act(async () => view.unmount());
  await c.stop();
});

test("文案资源：中英文 key 完整对应，占位符一致", async () => {
  const { messages } = await import("../client/messages.ts");
  const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (typeof v === "string" ? [[p + k, v]] : flat(v, `${p}${k}.`)));
  const base = (k) => k.replace(/_(zero|one|two|few|many|other)$/, "");
  const names = (v) => [...v.matchAll(/{{\s*([^}\s,]+)[^}]*}}/g)].map((m) => m[1]).sort().join(",");
  const en = new Map(flat(messages.resources.en));
  const zh = new Map(flat(messages.resources.zh));
  const enBases = new Set([...en.keys()].map(base));
  const zhBases = new Set([...zh.keys()].map(base));
  assert.deepEqual([...enBases].filter((k) => !zhBases.has(k)), [], "zh 缺少的 key");
  assert.deepEqual([...zhBases].filter((k) => !enBases.has(k)), [], "zh 多出的 key");
  for (const [key, value] of zh) {
    const source = en.get(key) ?? en.get(`${base(key)}_other`);
    assert.equal(names(value), names(source), `占位符不一致：${key}`);
  }
});

for (const source of ["Codex", "PI", "empty"]) {
  test("手机独立弹层能渲染模型列表与空态：" + source, async () => {
    const c = contribute();
    const be = backend();
    const models = Array.from({ length: 9 }, (_, i) => ({ id: "m" + i, label: "Model " + i, thinking: [] }));
    be.handlers.providers = () => [{ id: "codex", label: "Codex" }];
    be.handlers.models = () => ({ models, modes: [] });
    be.handlers.piModels = () => source === "empty" ? [] : models.map(m => ({
      kind: "api", provider: "local", protocol: "openai", model: m.id, label: m.label,
      baseUrl: "http://localhost:8080", write: false, shell: false,
    }));
    const s = screenProps({ view: "new" }, { layout: { compact: true, platform: "android" } });
    const view = await mount(be, h(c.screen.Component, s.props));
    let sheet;
    try {
      if (source === "Codex") {
        await press(view, "Provider");
        await press(view, "Codex");
        await press(view, "模型");
      } else {
        await press(view, "独立 API");
        await press(view, "从 PI 导入");
      }
      // 手机用独立的 Portal 绘制内容，只恢复 SDK 上下文。
      sheet = await mount(be, view.root.findByType("ModalContent").props.children);
      if (source === "empty") {
        assert.match(output(sheet), /本机 PI 暂无已配置的模型/);
      } else {
        assert.ok(sheet.root.findByType("TextInput"));
        await press(sheet, "Model 8");
        if (source === "Codex") assert.match(output(view), /Model 8/);
        else assert.equal(find(view, "模型 ID", "TextInput").props.value, "m8");
      }
    } finally {
      await act(async () => { sheet?.unmount(); view.unmount(); });
      await c.stop();
    }
  });
}

test("多个同名 Host 各自注册入口，点同名秘书时保留各自的导航和身份", async () => {
  const hosts = ["srv_A123", "srv_a123"].map(serverId => ({ serverId, label: "Mac" }));
  const ids = new Set();
  for (const { serverId } of hosts) {
    const c = contribute(serverId, hosts);
    const be = backend();
    be.handlers.list = () => [{ id: "work", name: "Work", avatar: "", revision: 1, attention: 0, running: 0, unread: 0 }];
    const { props, opened } = screenProps({}, { host: { id: serverId, label: "Mac" }, layout: { compact: true, platform: "android" } });
    await flush();
    assert.match(c.item.id, /^[a-z][a-z0-9-]*$/);
    ids.add(c.item.id);
    const view = await mount(be, h(c.item.Component, { ...props, currentScreen: null }));
    await press(view, "Mac · " + serverId.slice(-4) + " · Work");
    assert.deepEqual(opened, [{ screenId: c.screen.id, params: { host: serverId, id: "work" } }]);
    await act(async () => view.unmount());
    await c.stop();
  }
  assert.equal(ids.size, 2);
});

test("主机切换后忽略旧秘书参数，迟到的主机信息不会复活已卸载的入口", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.list = () => [{ id: "b", name: "Personal", avatar: "", revision: 1, attention: 0, running: 0, unread: 0 }];
  const view = await mount(be, h(c.screen.Component, screenProps({ host: "other", id: "a", view: "settings" }).props));
  assert.match(output(view), /Personal/);
  assert.equal(be.of("detail").length, 0);
  await act(async () => view.unmount());
  await c.stop();
  const delayed = Promise.withResolvers();
  const pending = contribute("h", [], () => delayed.promise);
  await pending.stop();
  delayed.resolve({ self: { serverId: "h" } });
  await flush();
  assert.equal(pending.added.item, undefined);
});

for (const [platform, showEvent, hideEvent] of [
  ["android", "keyboardDidShow", "keyboardDidHide"],
  ["ios", "keyboardWillShow", "keyboardWillHide"],
]) {
  test(`${platform} 键盘只让出被挡住的区域，系统已缩窗时不重复上移，收起后保留草稿`, async t => {
    const listeners = new Map();
    native.Platform.OS = platform;
    native.Keyboard = {
      metrics: () => undefined,
      addListener(name, callback) {
        listeners.set(name, callback);
        return { remove: () => listeners.delete(name) };
      },
    };
    t.after(() => { native.Platform.OS = "web"; delete native.Keyboard; });
    const c = contribute();
    const be = backend();
    be.handlers.detail = () => detailB();
    const { props } = screenProps({ id: "b" }, { layout: { compact: true, platform } });
    let bottom = 760;
    const view = await mount(be, h(c.screen.Component, props), undefined, language(), () => ({
      measureInWindow(callback) { callback(0, 90, 360, bottom - 90); },
    }));
    try {
      const frame = () => {
        let node = find(view, "消息", "TextInput").parent;
        while (node && !(node.type === "View" && node.props.onLayout)) node = node.parent;
        return node;
      };
      const inset = () => frame().props.style.paddingBottom;
      await type(view, "消息", "未发送草稿");
      const show = screenY => act(async () => {
        listeners.get(showEvent)({ endCoordinates: { screenY, height: 800 - screenY } });
      });
      await show(470);
      assert.equal(inset(), 290);
      await show(420);
      assert.equal(inset(), 340);
      bottom = 420;
      await act(async () => frame().props.onLayout());
      assert.equal(inset(), 0);
      bottom = 760;
      await act(async () => frame().props.onLayout());
      assert.equal(inset(), 340);
      await act(async () => listeners.get(hideEvent)());
      assert.equal(inset(), 0);
      assert.equal(find(view, "消息", "TextInput").props.value, "未发送草稿");
    } finally {
      await act(async () => view.unmount());
      await c.stop();
    }
    assert.equal(listeners.size, 0);
  });
}

test("主对话保留原话和秘书回复；一条任务行随进度更新，胶囊按状态筛选", async () => {
  const c = contribute();
  const be = backend();
  const review = task({
    id: "review", requestId: "u1", title: "检查官网回归", status: "waiting", stage: "reviewing",
    attention: "已收到回报，等待秘书核对",
    history: [{ at: now, version: 1, text: "私有调度 task_inspect agent-raw" }],
  });
  be.handlers.detail = () => detailA({
    messages: [
      { id: "u0", role: "user", at: now - 5000, text: "现在几点？" },
      { id: "a0", role: "assistant", at: now - 4000, text: "下午两点。" },
      { id: "u1", role: "user", at: now - 3000, text: "检查官网回归" },
      { id: "e1", role: "event", at: now - 2000, text: "不要展示 task_delegate event-raw", taskId: "review" },
      { id: "a1", role: "assistant", at: now - 1000, text: "我来检查。", taskId: "review" },
    ],
    tasks: [
      review,
      task({ id: "blocked", title: "等待批准发布", status: "waiting", stage: "decision", attention: "请选择发布时间" }),
      task({ id: "old", title: "以前的任务", status: "completed", stage: "completed" }),
    ],
    proposals: [],
  });
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props));
  assert.match(output(view), /现在几点？.*下午两点。.*检查官网回归/);
  assert.doesNotMatch(output(view), /task_delegate|event-raw|agent-raw/);
  assert.equal(view.root.findAll((n) => n.type === "Pressable" && n.props.accessibilityLabel === "查看任务 检查官网回归").length, 1);
  assert.equal(has(view, "关闭任务面板"), false);
  assert.ok(has(view, "待处理 1") && has(view, "运行中 1") && has(view, "已完成 1"));
  assert.match(output(view), /秘书核对中/);

  await press(view, "运行中 1");
  assert.ok(has(view, "检查官网回归"));
  assert.ok(!has(view, "等待批准发布") && !has(view, "以前的任务"));
  await press(view, "待处理 1");
  assert.ok(has(view, "等待批准发布"));
  assert.ok(!has(view, "检查官网回归") && !has(view, "以前的任务"));

  Object.assign(review, { status: "completed", stage: "completed", attention: undefined, result: "官网功能正常" });
  await act(async () => be.emit("a"));
  await flush();
  assert.ok(!has(view, "运行中 1") && has(view, "已完成 2"));
  await press(view, "查看任务 检查官网回归");
  assert.match(output(view), /任务详情.*官网功能正常/);
  await act(async () => view.unmount());
  await c.stop();
});

test("同一工作区的不同助手各有会话；合并同一助手的多轮报告并展开全文", async () => {
  const c = contribute();
  const be = backend();
  const long = "第一次独立分析。".repeat(30) + "完整报告的末尾";
  const grouped = task({
    id: "discussion", title: "讨论重构", rounds: 2, stage: "running", workspaceId: "one-workspace",
    executions: [
      { agentId: "codex-1", provider: "codex", model: "gpt", role: "participant", at: now - 3000, version: 1, phase: "done", outcome: "之前的讨论意见" },
      { agentId: "gemini-1", provider: "antigravity", model: "gemini-4-neon", role: "participant", at: now - 2000, version: 1, phase: "running" },
      { agentId: "codex-1", provider: "codex", model: "gpt", role: "participant", at: now - 1000, version: 1, phase: "done", outcome: long },
    ],
  });
  be.handlers.detail = () => detailA({ tasks: [grouped], proposals: [] });
  const s = screenProps({ id: "a" });
  const view = await mount(be, h(c.screen.Component, s.props));
  await press(view, "运行中 1");
  await press(view, "讨论重构");
  const text = output(view);
  assert.match(text, /第 2 轮讨论/);
  assert.match(text, /共 2 轮/);
  for (const label of ["Codex", "gpt", "Gemini", "gemini-4-neon"]) {
    assert.ok(text.includes(`"${label}"`), `详情应包含 ${label}`);
  }
  assert.doesNotMatch(text, /之前的讨论意见|完整报告的末尾/);
  const sessions = view.root.findAll((n) => n.type === "Pressable" && n.props.accessibilityLabel === "打开会话");
  assert.equal(sessions.length, 2);
  for (const session of sessions) await act(async () => session.props.onPress());
  assert.deepEqual(s.nav.agents, ["codex-1", "gemini-1"]);
  await press(view, "打开工作区");
  assert.deepEqual(s.nav.workspaces, ["one-workspace"]);
  await press(view, "展开全文");
  assert.ok(output(view).includes("完整报告的末尾"));
  await press(view, "展开各轮明细");
  assert.ok(output(view).includes("之前的讨论意见"));
  await act(async () => view.unmount());
  await c.stop();
});

test("真实审批在对话里只计一次，保留原生跳转并传递准确的审批范围", async () => {
  const c = contribute();
  const be = backend();
  const inline = { taskId: "review", agentId: "worker-1", requestId: "read-1", title: "读取工作区文件", description: "src/index.ts", canRespond: true };
  const native = { agentId: "hidden-1", requestId: "shell-2", title: "检查待审批命令", canRespond: false };
  let approvals = [inline, inline, native];
  be.handlers.detail = () => detailA({
    approvals, proposals: [], pendingApproval: approvals.includes(native),
    tasks: [
      task({ id: "review", title: "检查官网", status: "waiting", stage: "approval" }),
      task({ id: "not-blocked", title: "归纳结论", status: "waiting", stage: "reviewing", attention: "等待秘书核对" }),
    ],
  });
  const s = screenProps({ id: "a" });
  const view = await mount(be, h(c.screen.Component, s.props));
  assert.ok(has(view, "待处理 2") && has(view, "运行中 1"));
  assert.ok(!has(view, "关闭任务面板"));
  assert.match(output(view), /src\/index\.ts/);
  await press(view, "打开会话处理");
  assert.deepEqual(s.nav.agents, ["hidden-1"]);
  assert.deepEqual(be.of("approve"), []);

  let finish;
  be.handlers.approve = () => new Promise((resolve) => { finish = resolve; });
  await act(async () => {
    find(view, "拒绝").props.onPress();
    find(view, "拒绝").props.onPress();
  });
  assert.equal(find(view, "允许").props.disabled, true);
  assert.deepEqual(be.of("approve"), [{ secretaryId: "a", taskId: "review", agentId: "worker-1", requestId: "read-1", decision: "deny" }]);
  approvals = [native];
  await act(async () => { finish({ ok: true }); be.emit("a"); });
  await flush();
  assert.ok(!has(view, "拒绝") && !has(view, "允许"));
  await act(async () => view.unmount());
  await c.stop();
});

test("工具检测给出宿主设置和重新检测入口，恢复后保留当前草稿", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.detail = () => detailA({ proposals: [] });
  let issue = "host";
  be.handlers.readiness = () => issue ? { issue } : {};
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props));
  assert.ok(be.of("readiness").some(({ provider }) => provider === "claude"));
  assert.match(output(view), /设置 → 对应主机 → 工具与提示词 → 代理工具 → 启用工具/);
  await type(view, "消息", "检查好了就发");
  issue = undefined;
  await press(view, "重新检测");
  assert.doesNotMatch(output(view), /代理工具未开启/);
  assert.equal(find(view, "消息", "TextInput").props.value, "检查好了就发");
  assert.equal(be.of("send").length, 0);
  await act(async () => view.unmount());
  await c.stop();
});

test("窄屏从任务详情回对话补充，保留草稿并只在发送时关联原任务", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.detail = () => detailA({ proposals: [] });
  be.handlers.send = () => ({ ok: true });
  const s = screenProps({ id: "a" }, { layout: { compact: true, platform: "web" } });
  const view = await mount(be, h(c.screen.Component, s.props));
  await type(view, "消息", "再检查边界情况");
  await press(view, "运行中 1");
  await press(view, "文档同步");
  await press(view, "回对话补充");
  assert.ok(!has(view, "关闭任务面板"));
  assert.equal(find(view, "消息", "TextInput").props.value, "再检查边界情况");
  assert.match(output(view), /补充任务：文档同步/);
  assert.deepEqual(be.of("send"), []);
  await press(view, "发送");
  assert.equal(be.of("send").at(-1).taskId, "t3");
  assert.equal(be.of("send").at(-1).text, "再检查边界情况");
  await act(async () => view.unmount());
  await c.stop();
});

test("首次创建默认选用兼容模型和推荐审批，项目可选，示例填草稿且关联所选项目", async () => {
  const c = contribute();
  const be = backend();
  be.handlers.providers = () => [{ id: "pi", label: "Pi" }, { id: "codex", label: "Codex" }];
  be.handlers.models = ({ provider }) => {
    assert.equal(provider, "codex");
    return {
      models: [{ id: "gpt", label: "GPT", thinking: [] }],
      modes: [{ id: "auto-review", label: "Auto review" }],
      recommendedMode: "auto-review",
    };
  };
  be.handlers.projects = () => projects;
  be.handlers.save = ({ settings }) => secretary({ id: "new", ...settings });
  const s = screenProps({ view: "new" });
  const view = await mount(be, h(c.screen.Component, s.props));
  await type(view, "名称", "工作秘书");
  await press(view, "官网");
  assert.equal(find(view, "官网").props.accessibilityState.checked, true);
  await press(view, "创建秘书");
  const [{ settings }] = be.of("save");
  assert.deepEqual(settings.model, { kind: "coding", provider: "codex", model: "gpt", mode: "auto-review" });
  assert.deepEqual(settings.projects, [projects[0]]);
  assert.equal(s.opened.at(-1).params.id, "new");
  await act(async () => view.unmount());

  be.handlers.detail = () => detailA({ secretary: secretary({ id: "new", ...settings }), messages: [], tasks: [], proposals: [] });
  const chat = await mount(be, h(c.screen.Component, screenProps({ id: "new" }).props));
  const example = "帮我检查 @官网 最近的改动，总结潜在风险和问题。";
  await press(chat, example);
  assert.equal(find(chat, "消息", "TextInput").props.value, example);
  assert.deepEqual(be.of("send"), []);
  be.handlers.send = () => ({ ok: true });
  await press(chat, "发送");
  assert.deepEqual(be.of("send")[0].projectIds, ["p1"]);
  assert.equal(be.of("send")[0].text, example);
  await act(async () => chat.unmount());
  await c.stop();
});

test("任务原始执行记录只在用户主动展开后可见", async () => {
  const c = contribute();
  const be = backend();
  const nativeId = "0f35bc26-f09e-4bb4-8cf8-8da21c27a7c3";
  be.handlers.detail = () => detailA({
    messages: [{ id: "u1", role: "user", at: now - 2000, text: "检查官网" }],
    tasks: [task({
      id: "review", requestId: "u1", title: "检查官网", stage: "running",
      history: [{ at: now, version: 1, text: `执行已提交 ${nativeId}` }],
    })],
    proposals: [],
  });
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props));
  assert.ok(!output(view).includes(nativeId), "主对话隐藏原始 ID");
  await press(view, "运行中 1");
  assert.ok(!output(view).includes(nativeId), "任务索引隐藏原始 ID");
  await press(view, "检查官网");
  assert.ok(!output(view).includes(nativeId), "详情初始隐藏原始 ID");
  await press(view, "展开需求与日志");
  assert.ok(output(view).includes(nativeId), "展开执行记录仍可以查看原文");
  await act(async () => view.unmount());
  await c.stop();
});

test("秘书创建底层会话时保留未发送的对话草稿", async () => {
  const c = contribute();
  const be = backend();
  let agentId;
  be.handlers.detail = () => detailA({ agentId, proposals: [] });
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props));
  await type(view, "消息", "等这一轮完成后再发");
  agentId = "new-native-agent";
  await act(async () => be.emit("a"));
  await flush();
  assert.equal(find(view, "消息", "TextInput").props.value, "等这一轮完成后再发");
  await act(async () => view.unmount());
  await c.stop();
});

test("提供商单独禁用工具时只在用户点击后发出启用请求，保持草稿并自动重检", async () => {
  const c = contribute();
  const be = backend();
  let disabled = true;
  be.handlers.detail = () => detailA({
    secretary: secretary({ model: { kind: "coding", provider: "codex", model: "gpt" } }),
    proposals: [],
  });
  be.handlers.readiness = () => disabled ? { issue: "provider" } : {};
  be.handlers.enableTools = () => {
    disabled = false;
    return { ok: true };
  };
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props));
  assert.ok(output(view).includes("所有会话"));
  assert.deepEqual(be.of("enableTools"), []);
  await type(view, "消息", "开启后处理这个请求");
  await press(view, "为 codex 启用工具");
  assert.deepEqual(be.of("enableTools"), [{ provider: "codex" }]);
  assert.equal(be.of("readiness").length, 2);
  assert.ok(!has(view, "为 codex 启用工具"));
  assert.equal(find(view, "消息", "TextInput").props.value, "开启后处理这个请求");
  assert.deepEqual(be.of("send"), []);
  await act(async () => view.unmount());
  await c.stop();
});

test("加载历史后实时消息推进，分页交界处的对话不消失", async () => {
  const c = contribute();
  const be = backend();
  const message = i => ({ id: String(i), at: now + i, role: "user", text: "历史消息-" + i });
  let tail = [3, 4, 5];
  be.handlers.detail = ({ before }) => detailA({
    messages: (before ? [1, 2] : tail).map(message), hasMore: !before, tasks: [], proposals: [],
  });
  const view = await mount(be, h(c.screen.Component, screenProps({ id: "a" }).props));
  await press(view, "加载更早的消息");
  tail = [4, 5, 6];
  await act(async () => be.emit("a"));
  await flush();
  for (let i = 1; i <= 6; i++) assert.ok(output(view).includes(message(i).text));
  assert.ok(!has(view, "加载更早的消息"));
  await act(async () => view.unmount());
  await c.stop();
});
