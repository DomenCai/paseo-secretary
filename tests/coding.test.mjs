import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { createCoding } from "../server/coding.ts";

const model = { kind: "coding", provider: "pi", model: "vendor/model", mode: "default", thinking: "high" };
const caps = { tools: true, appendSystemPrompt: true, disabledTools: [] };

function fixture(t) {
  const dir = mkdtempSync(join(import.meta.dirname, "coding-"));
  const secretary = { id: "work", name: "Work", idleHours: 24, model };
  const state = { secretary };
  const store = {
    get: () => structuredClone(state),
    update: (_, apply) => apply(state),
    dir: () => dir,
  };
  const hooks = new Map();
  const server = { addHook(name, hook) {
    hooks.set(name, hook);
    return () => hooks.delete(name);
  } };
  const f = {
    created: [], sends: [], drafts: [], hooks, state, caps,
    reloads: 0, releases: 0, coding: createCoding(server, store),
    controller: new AbortController(),
    reply() {
      f.emit({ type: "timeline", item: { type: "assistant_message", text: "结果" } });
      f.emit({ type: "turn_completed" });
    },
  };
  t.after(() => {
    f.coding.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  const agents = {
    ref: id => { assert.equal(id, f.agent.id); return f.handle; },
    async create(options) {
      f.created.push(options);
      const { agentId, metadata, background, cwd } = options;
      const agent = f.agent = {
        id: agentId, metadata, background, cwd, provider: model.provider, model: model.model,
        currentModeId: model.mode, thinkingOptionId: model.thinking, pendingPermissions: [], status: "idle",
      };
      const open = async () => {
        f.open = await hooks.get("agent.open.before")({ request: {
          agentId, cwd, background, metadata, provider: model.provider, purpose: "interactive",
          tools: [{ name: "original" }], appendSystemPrompt: ["原生角色"], capabilities: f.caps,
        } });
      };
      await open();
      return f.handle = {
        id: agentId,
        current: () => agent,
        queue: { async list() { return { items: f.queued ?? [] }; } },
        async refresh() { return { agent }; },
        async reload() { f.reloads++; await open(); return { agent }; },
        timeline: {
          subscribe(fn) {
            f.emit = event => fn({ agentId, event });
            return Object.assign(() => { f.releases++; }, {
              ready: Promise.resolve().then(() => { f.ready = true; }),
            });
          },
          async refetch() { return { agent, entries: f.entries ?? [] }; },
        },
        async send(text, options) {
          assert.equal(f.ready, true);
          f.ready = false;
          f.sends.push({ text, options });
          await f.reply();
        },
      };
    },
  };
  f.turn = {
    secretary, store, paseo: { agents }, input: { secretaryId: "work", requestId: "req", text: "原文", attachments: [] },
    signal: f.controller.signal, system: "本轮项目和偏好", onText: text => f.drafts.push(text),
    tools: [{ name: "lookup", description: "查询", input: z.object({}), async run() { return "第一轮"; } }],
    history: [{ role: "user", text: "上一条" }],
  };
  f.restart = () => {
    f.coding.dispose();
    f.coding = createCoding(server, store);
  };
  f.run = () => f.coding.run(f.turn, model);
  return f;
}

test("固定原生模型、追加角色、图片和文件、流式合并与审批提示", async t => {
  const f = fixture(t);
  f.turn.input.attachments = [
    { name: "photo.png", mime: "image/png", base64: "YWJj" },
    { name: "../notes.txt", mime: "text/plain", base64: "YWJj" },
  ];
  f.reply = () => {
    for (const text of ["进", "展"]) f.emit({ type: "timeline", turnId: "one", item: { type: "assistant_message", text } });
    f.emit({ type: "permission_requested", request: { id: "p" } });
    assert.equal(f.state.session.pendingApproval, true);
    f.emit({ type: "permission_resolved", requestId: "p" });
    assert.equal(f.state.session.pendingApproval, false);
    f.emit({ type: "turn_completed", turnId: "one" });
    f.entries = [
      { turnId: "one", item: { type: "assistant_message", text: "最终答复" } },
      { turnId: "two", item: { type: "assistant_message", text: "无关" } },
    ];
  };
  assert.equal(await f.run(), "最终答复");
  assert.deepEqual(f.created[0].config, { provider: "pi/vendor/model", modeId: "default", thinkingOptionId: "high" });
  assert.equal(f.created[0].background, true);
  assert.equal(f.state.session.agentId, f.agent.id);
  assert.equal(f.open.appendSystemPrompt[0], "原生角色");
  assert.match(f.open.appendSystemPrompt[1], /秘书/);
  assert.deepEqual(f.open.tools.map(tool => tool.name), ["original", "lookup"]);
  assert.equal(f.sends[0].text, "原文");
  const { attachments, images, messageId } = f.sends[0].options;
  assert.equal(messageId, "req");
  assert.equal(f.sends[0].options.activeTurnBehavior, undefined);
  assert.deepEqual(images, [{ data: "YWJj", mimeType: "image/png" }]);
  assert.equal(attachments[0].text, f.turn.system);
  assert.match(attachments[1].text, /上一条/);
  assert.equal(attachments[1].contextKind, "chat_history");
  assert.match(attachments[1].text, /不要重复执行/);
  assert.equal(attachments[2].fileName, "notes.txt");
  assert.equal(attachments[2].type, "uploaded_file");
  assert.equal(dirname(attachments[2].path), f.agent.cwd);
  assert.equal(readFileSync(attachments[2].path, "utf8"), "abc");
  assert.equal(statSync(attachments[2].path).mode & 0o777, 0o600);
  assert.deepEqual(f.drafts.slice(0, 2), ["进", "进展"]);
  assert.match(f.drafts[2], /审批/);
  assert.equal(f.drafts[3], "进展");
  assert.equal(f.releases, 1);
});

test("工具按当前回合重新授权，拒绝其他秘书、外部会话及回合结束后的工具调用", async t => {
  const f = fixture(t);
  const reply = f.reply;
  await f.run();
  const tool = f.open.tools[1];
  const context = { agent: f.agent, signal: f.turn.signal };
  await assert.rejects(tool.execute({}, context), /授权/);
  f.turn.tools = [{ ...f.turn.tools[0], run: async () => "第二轮" }];
  f.turn.input.requestId = "next";
  f.reply = async () => {
    assert.equal((await tool.execute({}, context)).text, "第二轮");
    await assert.rejects(tool.execute({}, { ...context, agent: { ...f.agent, id: "foreign" } }), /授权/);
    await assert.rejects(tool.execute({}, { ...context, agent: { ...f.agent, metadata: {} } }), /授权/);
    reply();
  };
  await f.run();
  assert.equal(f.created.length, 1);
  assert.equal(f.sends[1].options.attachments.length, 1);
  f.turn.input.secretaryId = "personal";
  await assert.rejects(f.run(), /设置/);
  assert.equal(f.sends.length, 2);
});

test("空闲轮换保留历史，不打断运行或等待审批的原生会话", async t => {
  const f = fixture(t);
  await f.run();
  f.state.session.at = f.state.lastTurnAt = Date.now() - 25 * 3600000;
  f.agent.status = "running";
  await assert.rejects(f.run(), /仍在运行/);
  f.agent.status = "idle";
  f.agent.pendingPermissions = [{}];
  await assert.rejects(f.run(), /审批/);
  f.agent.pendingPermissions = [];
  f.turn.input.requestId = "event:next";
  await f.run();
  assert.equal(f.created.length, 1);
  f.turn.input.requestId = "new";
  await f.run();
  assert.equal(f.created.length, 2);
  assert.match(f.sends.at(-1).options.attachments[1].text, /上一条/);
});

test("不支持角色或秘书工具时拒绝发送，模型变化后不自动切换", async t => {
  const f = fixture(t);
  for (const overrides of [{ tools: false }, { appendSystemPrompt: false }, { disabledTools: ["lookup"] }]) {
    f.caps = { ...caps, ...overrides };
    await assert.rejects(f.run(), /Harness/);
  }
  assert.equal(f.sends.length, 0);
  f.caps = caps;
  await f.run();
  f.agent.runtimeInfo = { model: "other" };
  await assert.rejects(f.run(), /模型/);
  assert.equal(f.sends.length, 1);
});

test("原生报错、连接恢复或空答复均暂停，不重发", async t => {
  const f = fixture(t);
  for (const [event, error] of [
    [{ type: "turn_failed", error: "quota" }, /quota/],
    [{ type: "turn_canceled", reason: "cancelled" }, /cancelled/],
    [{ type: "subscription_restored" }, /连接中断/],
    [{ type: "turn_completed" }, /没有收到/],
  ]) {
    f.reply = () => f.emit(event);
    await assert.rejects(f.run(), error);
  }
  assert.equal(f.sends.length, 4);
  assert.equal(f.releases, 4);
  assert.equal(f.created.length, 1);
});

test("用户叫停中断原生回合，插件退出仅解除订阅", async t => {
  const f = fixture(t);
  f.reply = () => f.controller.abort(new Error("用户叫停"));
  await assert.rejects(f.run(), /用户叫停/);
  assert.equal(f.reloads, 1);
  f.turn.signal = new AbortController().signal;
  f.reply = () => f.coding.dispose();
  await assert.rejects(f.run(), /aborted/);
  assert.equal(f.reloads, 1);
  assert.equal(f.releases, 2);
  assert.equal(f.hooks.size, 0);
});

test("创建期间修改设置不会写回旧会话，也不发送消息", async t => {
  const f = fixture(t);
  const pending = f.run();
  f.state.secretary = { ...f.state.secretary, revision: 2 };
  await assert.rejects(pending, /设置或会话已变更/);
  assert.equal(f.sends.length, 0);
  assert.equal(f.state.session, undefined);
});

test("外部插入消息或其他回合的答复不能成为本轮交付", async t => {
  const f = fixture(t);
  f.reply = () => f.emit({ type: "timeline", item: { type: "user_message", clientMessageId: "foreign" } });
  await assert.rejects(f.run(), /其他消息/);
  f.reply = () => {
    f.emit({ type: "timeline", turnId: "a", item: { type: "assistant_message", text: "进度" } });
    f.entries = [{ turnId: "b", item: { type: "assistant_message", text: "别的结果" } }];
    f.emit({ type: "turn_completed", turnId: "a" });
  };
  await assert.rejects(f.run(), /无法确认/);
});

test("原生中断失败保留未确认状态", async t => {
  const f = fixture(t);
  f.reply = () => {
    f.handle.reload = async () => { throw new Error("连接中断"); };
    f.controller.abort();
  };
  await assert.rejects(f.run(), /无法确认原生会话已停止/);
});

test("拒绝原生待派消息，重启后重建同一会话的工具绑定", async t => {
  const f = fixture(t);
  await f.run();
  f.restart();
  f.queued = [{ id: "other" }];
  await assert.rejects(f.run(), /原生队列/);
  assert.equal(f.reloads, 0);
  f.queued = [];
  f.turn.input.requestId = "next";
  await f.run();
  assert.equal(f.reloads, 1);
  assert.equal(f.created.length, 1);
  assert.equal(f.sends.length, 2);
  assert.equal(f.sends[1].options.attachments.length, 1);
});

test("取消早于直发回执时先等宿主接收，再重载，避免旧消息继续执行", async t => {
  const f = fixture(t);
  f.reply = async () => {
    f.controller.abort(new Error("取消"));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.reloads, 0);
  };
  await assert.rejects(f.run(), /取消/);
  assert.equal(f.reloads, 1);
});

test("叫停后按重载快照核对待审批和后续回合", async t => {
  const f = fixture(t);
  f.reply = () => {
    f.emit({ type: "permission_requested", request: { id: "approval" } });
    f.controller.abort(new Error("用户叫停"));
  };
  await assert.rejects(f.run(), /用户叫停/);
  assert.equal(f.state.session.pendingApproval, false);
  f.controller = new AbortController();
  f.turn.signal = f.controller.signal;
  f.reply = () => {
    f.agent.nextTurnPending = true;
    f.controller.abort();
  };
  await assert.rejects(f.run(), /无法确认原生会话已停止/);
});

test("禁止将未生效的思考等级或输出时已更换模型的答复当成指定模型的结果", async t => {
  const f = fixture(t);
  await f.run();
  f.agent.effectiveThinkingOptionId = null;
  await assert.rejects(f.run(), /思考等级/);
  f.agent.effectiveThinkingOptionId = "high";
  f.reply = () => {
    f.agent.runtimeInfo = { model: "other" };
    f.entries = [{ turnId: "t", item: { type: "assistant_message", text: "其他模型结果" } }];
    f.emit({ type: "turn_completed", turnId: "t" });
  };
  await assert.rejects(f.run(), /模型/);
  assert.equal(f.created.length, 1);
});

test("拒绝将秘书目录符号链接当作附件目录", async t => {
  const f = fixture(t);
  const dir = f.turn.store.dir();
  symlinkSync(dir, join(dir, "coding"), "dir");
  await assert.rejects(f.run(), /目录无效/);
  assert.equal(f.created.length, 0);
});
