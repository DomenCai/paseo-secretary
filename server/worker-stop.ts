import childProcess from "node:child_process";
import { isAbsolute } from "node:path";

// 0.21.1 的插件 API 没有 cancelAgent。仅使用宿主明确指定的 CLI 和本地目录。
export async function requestStop(agentId: string) {
  const { PASEO_CLI: cli, PASEO_HOME: home, PATH, HOME } = process.env;
  if (!cli || !isAbsolute(cli) || !home || !isAbsolute(home)) {
    throw new Error("宿主未指定绝对路径 PASEO_CLI 和 PASEO_HOME");
  }
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(agentId)) throw new Error("无效的原生会话 ID");
  await new Promise<void>((resolve, reject) => {
    childProcess.execFile(cli, ["stop", agentId, "--home", home, "--json"], {
      shell: false, timeout: 10_000, env: { PATH, HOME, PASEO_HOME: home },
    }, error => error ? reject(new Error("Paseo 未确认收到停止请求")) : resolve());
  });
}
