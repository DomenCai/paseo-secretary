import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { createChat } from "../server/chat.ts";

function fixture() {
  const states = new Map(["a", "b"].map(id => [id, {
    secretary: {
      id, name: id, revision: 1, description: "", preferences: "先问后写",
      model: id === "a" ? { kind: "api", model: "A" } : { kind: "coding", model: "B" },
      projects: [{ id: "p", name: "Project", preferences: "只读", description: "" }],
      temporaryPreferences: [
        { text: "已失效", expiresAt: Date.now() - 1000 },
        { text: "本周生效", expiresAt: Date.now() + 60_000 },
      ],
      maxRounds: 3, deadlock: "ask",
    },
    messages: [],
    tasks: [{
      id: id + "1", projectIds: ["p"], version: 1, request: "任务原话",
      requirements: "当前要求", executions: [{ version: 1, outcome: "done" }], status: "waiting", delivery: "received", tracking: { secret: "隐藏记录" },
    }],
  }]));
  const turns = [], notes = [], changes = [];
  function model(turn, model, key) {
    const promise = Promise.withResolvers();
    turns.push({ turn, model, key, ...promise });
    return promise.promise;
  }
  const tasks = {
    tools: () => [{ name: "task_delegate", run: async () => "ok" }],
    async note(_, input) {
      notes.push(input);
      states.get(input.secretaryId).tasks[0].version++;
    },
  };
  const chat = createChat({
    store: {
      get: id => structuredClone(states.get(id)),
      apiKey: id => { assert.equal(id, "a"); return "test-key"; },
      update: (id, fn) => fn(states.get(id)),
    },
    tasks, coding: { run: model }, runApi: model, createTools: () => [],
    readMemoryIndex: (_, id) => "index-" + id,
    changed: id => changes.push(id),
  });
  const send = (requestId, extra = {}) => chat.send({}, {
    secretaryId: "a", requestId, text: requestId, projectIds: [], attachments: [], ...extra,
  });
  return { chat, states, messages: states.get("a").messages, send, turns, notes, tasks, changes };
}

test("快速发送、按秘书串行、跨秘书并行、去重、流式草稿和近期历史", async () => {
  const { chat, states, messages, send, turns, changes } = fixture();
  await send("first", { attachments: [{ name: "a", mime: "image/png", base64: "YWJj" }] });
  await send("first");
  await send("second");
  await send("first", { secretaryId: "b" });
  await tick();
  assert.equal(turns.length, 2);
  assert.deepEqual(turns.map(t => t.model.model), ["A", "B"]);
  assert.equal(turns[0].key, "test-key");
  assert.equal(turns[1].key, undefined);
  assert.equal(turns[0].turn.input.attachments[0].base64, "YWJj");
  assert.equal(messages[0].attachments[0].base64, undefined);
  assert.deepEqual(messages.map(m => m.state), ["running", "queued"]);
  turns[0].turn.onText("草稿");
  assert.deepEqual(chat.live("a"), { busy: true, draft: "草稿" });
  assert.equal(chat.live("b").draft, undefined);
  assert.equal(changes.at(-1), "a");
  await assert.rejects(turns[0].turn.tools[0].run({}, new AbortController().signal), /新指令/);
  turns[0].resolve("done");
  turns[1].resolve("b done");
  await tick();
  assert.equal(turns.length, 3);
  turns[0].turn.onText("迟到");
  await assert.rejects(turns[0].turn.tools[0].run({}, new AbortController().signal), /回合已结束/);
  assert.deepEqual(turns[2].turn.history.map(m => m.text), ["first", "done"]);
  assert.equal(chat.live("a").draft, undefined);
  turns[2].resolve("done 2");
  await tick();
  await send("first");
  assert.equal(chat.live("a").busy, false);
  assert.ok(states.get("a").lastTurnAt);
  assert.equal(messages.length, 4);
  assert.equal(turns.length, 3);
});

test("引用校验、消息原文、任务版本、索引及预算、后台仅唤醒不记新指令", async () => {
  const { chat, states, messages, send, turns, notes } = fixture();
  await assert.rejects(send("event:forged"), /保留/);
  await assert.rejects(send("bad", { taskId: "b1" }), /任务/);
  await assert.rejects(send("bad", { projectIds: ["p2"] }), /项目/);
  assert.equal(messages.length, 0);
  for (let n = 0; n < 50; n++) messages.push({ id: String(n), role: "user", text: "x".repeat(32000) });
  await send("check", { text: "  补充要求，先看看  ", projectIds: ["p"], taskId: "a1" });
  await tick();
  const { turn } = turns[0];
  assert.equal(turn.input.text, "  补充要求，先看看  ");
  assert.ok(turn.history.map(m => m.text).join("").length < 16100);
  assert.ok(turn.system.length < 32000);
  for (const text of ["本周生效", "index-a", "任务原话", "当前要求", '"version":2', "3 轮", '"projectIds":["p"]', '"taskId":"a1"']) {
    assert.ok(turn.system.includes(text), text);
  }
  assert.doesNotMatch(turn.system, /已失效|隐藏记录|test-key|index-b/);
  turns[0].resolve("ok");
  await tick();
  states.get("a").tasks[0].executions.push({ version: 2, outcome: "done" });
  chat.followUp({}, "a", "a1", "任务回报");
  await tick();
  assert.deepEqual(turns[1].model, states.get("a").secretary.model);
  assert.equal(turns[1].turn.input.taskId, "a1");
  assert.match(turns[1].turn.input.requestId, /^event:/);
  assert.match(turns[1].turn.system, /后台任务事件/);
  assert.equal(messages.at(-1).role, "event");
  assert.equal(notes.length, 1);
  turns[1].resolve("已核实");
  await tick();
  assert.equal(messages.at(-1).taskId, "a1");
});

test("收窄范围立即记录，旧轮次工具、草稿和迟到结果失效", async () => {
  const { chat, send, turns, notes, messages } = fixture();
  chat.followUp({}, "a", "a1", "旧回报");
  await tick();
  const first = turns[0].turn;
  first.onText("旧草稿");
  await send("restrict", { taskId: "a1", text: "只查原因" });
  assert.equal(notes.length, 1);
  assert.equal(first.signal.aborted, true);
  await assert.rejects(first.tools[0].run({}, new AbortController().signal));
  first.onText("迟到");
  assert.equal(chat.live("a").draft, undefined);
  turns[0].resolve("旧交付");
  await tick();
  assert.equal(messages[0].state, "stopped");
  assert.equal(turns[1].turn.input.text, "只查原因");
  turns[1].resolve("新答复");
  await tick();
  assert.deepEqual(messages.filter(m => m.role === "assistant").map(m => m.text), ["新答复"]);
});

test("失败只暂停当前版本，同一秘书其他消息和任务不被吞掉", async () => {
  const { chat, send, messages, turns, states } = fixture();
  const tasks = states.get("a").tasks;
  tasks.push({ ...tasks[0], id: "a2" });
  chat.followUp({}, "a", "a1", "回报");
  await tick();
  await send("second");
  chat.followUp({}, "a", "a2", "其他任务回报");
  turns[0].reject(new Error("余额不足"));
  await tick();
  assert.deepEqual(messages.slice(0, 2).map(m => m.state), ["failed", "running"]);
  assert.match(messages.at(-1).text, /余额不足/);
  assert.equal(states.get("a").lastTurnAt, undefined);
  assert.equal(tasks[0].chatPausedVersion, 1);
  assert.equal(tasks[1].chatPausedVersion, undefined);
  turns[1].resolve("完成");
  await tick();
  assert.equal(turns[2].turn.input.taskId, "a2");
  turns[2].resolve("另一任务完成");
  await tick();
  chat.followUp({}, "a", "a1", "不重试");
  await tick();
  assert.equal(turns.length, 3);
  assert.equal(messages.at(-1).state, "stopped");
  await send("continue:new", { taskId: "a1", text: "继续" });
  await tick();
  assert.equal(turns.length, 4);
  turns[3].resolve("ok");
  await tick();
  assert.equal(chat.live("a").busy, false);
});

test("取消和销毁阻止后续输出，后台任务变版后旧结果不交付", async () => {
  const { chat, states, send, turns, messages } = fixture();
  await send("first");
  await send("second");
  chat.stop("a");
  assert.equal(chat.live("a").busy, false);
  assert.ok(messages.every(m => m.state === "stopped"));
  turns[0].resolve("obsolete");
  await tick();
  chat.followUp({}, "a", "a1", "回报");
  await tick();
  states.get("a").tasks[0].version++;
  turns[1].resolve("obsolete");
  await tick();
  assert.equal(messages.at(-1).state, "stopped");
  await send("last");
  chat.dispose();
  assert.ok(turns[2].turn.signal.aborted);
  turns[2].reject(new Error("abort"));
  await tick();
  assert.ok(messages.every(m => m.state === "stopped"));
  await assert.rejects(send("late"), /关闭/);
});

test("补充要求不阻塞发送，记录失败不启动模型", async () => {
  const { tasks, send, turns, messages } = fixture();
  const receipt = Promise.withResolvers();
  tasks.note = () => receipt.promise;
  await send("task", { taskId: "a1" });
  assert.equal(turns.length, 0);
  receipt.reject(new Error("无法确认停止"));
  await tick();
  assert.equal(turns.length, 0);
  assert.equal(messages[0].state, "failed");
  assert.match(messages[1].text, /无法确认停止/);
});

test("项目与任务引用冲突时不改变已有任务或发送消息", async () => {
  const { states, send, messages, notes } = fixture();
  const projects = states.get("a").secretary.projects;
  projects.push({ id: "other", name: "Other" });
  await assert.rejects(send("stop", { taskId: "a1", projectIds: ["other"] }), /不一致/);
  projects.shift();
  await assert.rejects(send("stop", { taskId: "a1" }), /解除关联/);
  assert.equal(messages.length, 0);
  assert.equal(notes.length, 0);
});

test("问进度只查阅原任务，不改版本、不取消在途回合，不允许重开或重新派发", async () => {
  const { chat, states, notes, send, turns } = fixture();
  const task = states.get("a").tasks[0];
  chat.followUp({}, "a", task.id, "等待交付");
  await tick();
  await send("q1", { taskId: task.id, text: "进展怎么样了？" });
  assert.equal(turns[0].turn.signal.aborted, false);
  turns[0].resolve("回报核对完毕");
  await tick();
  assert.equal(states.get("a").lastTurnAt, undefined);
  assert.match(turns[1].turn.system, /只查询/);
  await assert.rejects(turns[1].turn.tools[0].run({}, new AbortController().signal), /权限/);
  turns[1].resolve("查询中");
  await tick();
  Object.assign(task, { status: "completed", result: "已交付", archivedAt: Date.now() });
  for (const text of ["任务停止了吗？", "进度", "只看进度", "这个修复好了吗？", "查一下", "目前做到哪一步了", "给我看看结果", "what is the status?"]) {
    await send(text, { taskId: task.id, text });
    await tick();
    assert.match(turns.at(-1).turn.system, /只查询/);
    turns.at(-1).resolve("查到了");
    await tick();
  }
  assert.equal(notes.length, 0);
  assert.equal(task.version, 1);
  assert.equal(task.result, "已交付");
});

test("旧工具因用户插话失败后仍执行新消息，保留前一轮限制", async () => {
  const { send, turns, messages } = fixture();
  await send("initial", { text: "x".repeat(8000) + "，只看不改" });
  await send("new", { text: "还有最新日志" });
  await assert.rejects(turns[0].turn.tools[0].run({}, new AbortController().signal), /新指令/);
  turns[0].reject(new Error("工具 task_delegate 执行失败"));
  await tick();
  assert.equal(messages[1].state, "running");
  assert.match(turns[1].turn.history[0].text, /只看不改/);
  assert.match(turns[1].turn.history[0].text, /中断记录/);
  turns[1].resolve("已核对");
  await tick();
});

test("后台事件限定版本与任务，排队期间同版本改状态不再唤醒", async () => {
  const { chat, states, messages, turns, send, tasks } = fixture();
  const task = states.get("a").tasks[0];
  await send("busy");
  chat.followUp({}, "a", task.id, "回报");
  task.status = "running";
  turns[0].resolve("done");
  await tick();
  assert.equal(turns.length, 1);
  assert.equal(messages[1].state, "stopped");
  task.status = "waiting";
  task.delivery = "unsent";
  task.requirements = "旧".repeat(3000) + "，仅检查";
  tasks.tools = () => [{ name: "task_resolve", run: async () => "ok" }];
  chat.followUp({}, "a", task.id, "旧回合结束", "update");
  await tick();
  assert.match(turns[1].turn.system, /仅检查/);
  const tool = turns[1].turn.tools[0];
  const signal = new AbortController().signal;
  await assert.rejects(tool.run({ action: "complete", taskId: task.id, version: 1 }, signal), /旧版/);
  await assert.rejects(tool.run({ action: "ask", taskId: "other", version: 1 }, signal), /版本/);
  assert.equal(await tool.run({ action: "ask", taskId: task.id, version: 1 }, signal), "ok");
  turns[1].resolve("等待用户");
  await tick();
});

test("单独引用任务时工具收窄到任务项目，其他项目收窄不影响当前任务", async () => {
  const { states, send, tasks, turns } = fixture();
  states.get("a").secretary.projects.push({ id: "q", name: "Q", description: "", preferences: "" });
  let scope;
  tasks.tools = (_, __, input) => {
    scope = input.projectIds;
    return [{ name: "project_shell", run: async () => "ok" }];
  };
  await assert.rejects(send("bad", { taskId: "a1", projectIds: ["p", "q"] }), /不一致/);
  await send("work", { taskId: "a1" });
  await tick();
  assert.deepEqual(scope, ["p"]);
  await send("readonly", { projectIds: ["q"], text: "只查原因" });
  assert.equal(turns[0].turn.signal.aborted, false);
  turns[0].resolve("ok");
  await tick();
  await assert.rejects(turns[1].turn.tools[0].run({}, new AbortController().signal), /只读/);
  turns[1].resolve("只读完成");
  await tick();
});

test("未指定任务时只推断唯一在途目标，有歧义则询问", async () => {
  const { states, notes, send, turns } = fixture();
  const { tasks, secretary } = states.get("a");
  secretary.projects.push({ id: "q", name: "Q", description: "", preferences: "" });
  tasks[0].status = "running";
  tasks.push({ ...tasks[0], id: "a2", projectIds: ["q"] });
  await send("ambiguous", { text: "先停止这个任务" });
  assert.equal(notes.length, 0);
  assert.match(turns[0].turn.system, /请列出候选/);
  turns[0].resolve("请确认目标");
  await tick();
  await send("narrow", { projectIds: ["p"], text: "只查原因" });
  assert.equal(notes[0].taskId, "a1");
  await tick();
  assert.match(turns[1].turn.system, /唯一在途任务 a1/);
  turns[1].resolve("停止请求已提交");
  await tick();
  tasks.pop();
  await send("stop", { text: "先停下" });
  assert.equal(notes[1].taskId, "a1");
  await tick();
  turns[2].resolve("已请求停止");
  await tick();
});

test("旧回报已进入模型后执行现场变化，工具和迟到交付都失效", async () => {
  const { chat, states, messages, turns } = fixture();
  const task = states.get("a").tasks[0];
  chat.followUp({}, "a", task.id, "旧回报");
  await tick();
  task.status = "running";
  await assert.rejects(turns[0].turn.tools[0].run({ taskId: task.id, version: 1 }, new AbortController().signal), /状态已变化/);
  turns[0].resolve("旧成果");
  await tick();
  assert.deepEqual(messages.map(m => m.state), ["stopped"]);
});

test("后台回报缺少当前版本执行证据时不再派发，用户明确继续仍可处理", async () => {
  const { chat, states, messages, turns } = fixture();
  const task = states.get("a").tasks[0];
  task.version++;
  chat.followUp({}, "a", task.id, "迟到的旧版结果");
  await tick();
  assert.equal(turns.length, 0);
  assert.equal(messages[0].state, "stopped");
  task.delivery = "unsent";
  chat.followUp({}, "a", task.id, "明确继续", "continue");
  await tick();
  assert.equal(turns.length, 1);
  assert.match(turns[0].turn.system, /明确继续/);
  turns[0].resolve("已核对");
  await tick();
});

test("待审批的唯一在途任务也能收到英文叫停和只读指令，否定句不误停", async () => {
  for (const text of ["Stop this task", "Only investigate the cause", "Do not change files", "现在不只查原因，请修复问题"]) {
    const { states, send, notes, turns } = fixture();
    states.get("a").tasks[0].tracking = { runs: [{ phase: "received", permissions: ["request"] }] };
    await send("request", { text });
    await tick();
    assert.equal(notes[0]?.taskId, text.startsWith("现在") ? undefined : "a1");
    turns[0].resolve("ok");
    await tick();
  }
});

test("模型历史不带已解绑项目的消息或其任务回报，原记录不删除", async () => {
  const { states, messages, send, turns } = fixture();
  states.get("a").tasks.push({ id: "old-task", projectIds: ["old"] });
  messages.push({ id: "old-message", role: "user", text: "旧请求", projectIds: ["p", "old"] },
    { id: "old-report", role: "assistant", text: "旧回报", taskId: "old-task" },
    { id: "recent", role: "user", text: "新请求", projectIds: ["p"] });
  await send("now");
  await tick();
  assert.deepEqual(turns[0].turn.history.map(m => m.id), ["recent"]);
  assert.equal(messages[0].text, "旧请求");
  turns[0].resolve("ok");
  await tick();
});

test("核对回报时停止或只回复文字，保留回报并交给用户决定", async () => {
  for (const stop of [true, false]) {
    const { chat, states, turns } = fixture();
    const task = states.get("a").tasks[0];
    chat.followUp({}, "a", task.id, "执行完成");
    await tick();
    if (stop) chat.stop("a");
    turns[0].resolve("还需要考虑其他因素");
    await tick();
    assert.equal(task.chatPausedVersion, task.version);
    assert.match(task.attention, /尚未确认交付/);
    assert.equal(task.executions[0].outcome, "done");
  }
});
