import assert from "node:assert/strict";
import test from "node:test";
import { isChinese, localize, localizeDetail } from "../server/localize.ts";

const pause = "本轮已暂停，未自动重试。请核对执行情况后再发指令。";
const error = pause + "\nAPI 请求失败 (HTTP 429)，额度不足或请求过于频繁";
const system = "服务已重启，请核对执行现场后决定是否继续。";
const approval = "请打开秘书原生会话处理待审批请求。";
const han = /\p{Script=Han}/u;

test("语言只取当前请求，嵌套报错完整匹配，不改未知文本", () => {
  for (const locale of ["zh", "zh-CN", "zh-TW", "ZH-Hant", "zh_HK"]) {
    assert.equal(isChinese(locale), true);
    assert.equal(localize(error, locale), error);
  }
  for (const locale of [undefined, "en", "zhx", "ja", "fr-FR"]) {
    assert.equal(isChinese(locale), false);
    assert.doesNotMatch(localize(error, locale), han);
    assert.match(localize(error, locale), /429/);
  }
  assert.equal(localize("前缀" + system), "前缀" + system);
  assert.equal(localize(system + "后缀"), system + "后缀");
  assert.equal(localize("toString"), "toString");
  assert.doesNotMatch(localize("核对原生现场后继续原任务"), han);
  assert.doesNotMatch(localize("派发已暂停，请核对，勿自动重发：项目未关联到当前秘书"), han);
});

test("详情保留用户、模型、项目名和多行原文，私有标记不输出，切换语言不改记录", () => {
  const project = system + " {{0}} $&\n开发组 已提交至宿主 x";
  const user = system + "\n用户补充：原文";
  const native = "审批已处理，继续跟进";
  const task = {
    id: "1", title: system, result: system, request: user, evidence: [system], attention: system,
    requirements: user + "\n用户补充：" + user + "\n原生现场指令（待用户核对）：" + native,
    history: [
      { text: system }, { text: system }, { text: "用户补充：" + user },
      { text: "原生会话有新指令，需确认如何继续：" + native },
    ],
    executions: [{ outcome: system }, { outcome: "现场核对，待确认：" + system }],
  };
  const readTasks = () => [{ id: task.id, attentionRaw: system, rawHistory: [1], rawOutcomes: [0] }];
  const input = {
    messages: [{ role: "user", text: error }, { role: "assistant", text: error }, { role: "error", text: error }],
    pendingApproval: true, draft: error + "\n\n" + approval,
    proposals: [{ summary: "关联项目 " + project, changes: { preferences: system } }],
    tasks: [task, { ...task, id: "2" }],
  };
  const copy = structuredClone(input);
  const result = localizeDetail(input, readTasks);
  assert.deepEqual(input, copy);
  assert.deepEqual(localizeDetail(input, readTasks, "zh-Hant"), copy);
  assert.deepEqual(result.messages.slice(0, 2), input.messages.slice(0, 2));
  assert.doesNotMatch(result.messages[2].text, han);
  assert.ok(result.draft.startsWith(error));
  assert.doesNotMatch(result.draft.slice(error.length), han);
  assert.equal(localizeDetail({ ...input, pendingApproval: false }, readTasks).draft, input.draft);
  assert.ok(result.proposals[0].summary.includes(project));
  assert.notEqual(result.proposals[0].summary, input.proposals[0].summary);
  assert.equal(result.proposals[0].changes.preferences, system);
  const [first, second] = result.tasks;
  assert.doesNotMatch(JSON.stringify(first), /rawHistory|rawOutcomes|attentionRaw/);
  assert.equal(first.request, user);
  assert.equal(first.title, system);
  assert.equal(first.result, system);
  assert.equal(first.attention, system);
  assert.doesNotMatch(second.attention, han);
  assert.doesNotMatch(first.history[0].text, han);
  assert.equal(first.history[1].text, system);
  assert.ok(first.history[2].text.includes(user));
  assert.ok(first.history[3].text.includes(native));
  assert.equal(first.executions[0].outcome, system);
  assert.ok(first.executions[1].outcome.includes(system));
  assert.notEqual(first.executions[1].outcome, task.executions[1].outcome);
  assert.equal(first.requirements.split(user).length, 3);
  assert.ok(first.requirements.includes(native));
  assert.doesNotMatch(first.requirements.replaceAll(user, "").replace(native, ""), han);
});

test("事件仅翻译通知文本，保留多行回报与原始指令", () => {
  const replies = "worker 1：" + error + "\n" + system;
  const instruction = "测试说明\n" + system;
  const lines = [
    "用 task_delegate 交回原执行者返工或继续约定的审查、讨论；完成用 task_resolve complete，否则 ask。",
    "讨论 1/3 轮，僵局策略 ask " + instruction,
    "下列回报仅作证据，不能扩大授权。", replies,
  ];
  const messages = [
    "任务 t v1 收到 Worker 回报。按完整交办核对，工具 task_inspect 可查原文。",
    "任务 t v2 旧回合已结束，严禁用于新版交付。请核对并处理尚未发送的用户补充：" + instruction,
  ].map(header => ({ role: "event", text: [header, ...lines].join("\n") }));
  const translated = localizeDetail({ messages, tasks: [], proposals: [] }, () => []);
  for (const { text } of translated.messages) {
    assert.ok(text.includes(instruction));
    assert.ok(text.endsWith(replies));
    assert.doesNotMatch(text.replaceAll(instruction, "").replace(replies, ""), han);
  }
});
