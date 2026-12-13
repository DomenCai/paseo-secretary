import { spawn } from "node:child_process";
import { lstatSync } from "node:fs";
import { opendir } from "node:fs/promises";
import { join } from "node:path";

// sandbox-exec 按路径授权，无法区分同一文件在项目外的硬链接。
export async function checkLinks(root: string, signal: AbortSignal) {
  const dirs = [root];
  while (dirs.length) {
    const dir = dirs.pop()!;
    if (!lstatSync(dir).isDirectory()) throw new Error("Shell 项目目录已改变");
    for await (const entry of await opendir(dir)) {
      signal.throwIfAborted();
      const path = join(dir, entry.name);
      if (entry.isDirectory()) dirs.push(path);
      if (entry.isFile() && lstatSync(path).nlink !== 1) throw new Error("项目含硬链接，无法隔离 Shell");
    }
  }
}

// 只允许项目和系统运行库。命令和路径均不插入沙箱策略，子进程不继承宿主环境。
const profile = `(version 1)
(deny default)
(allow process-exec process-fork sysctl-read)
(allow file-read* (literal "/") (literal "/dev/null")
  (subpath "/bin") (subpath "/usr/bin") (subpath "/usr/lib") (subpath "/System/Library")
  (subpath (param "PROJECT")))`;

export function shell(root: string, command: string, write: boolean, signal: AbortSignal) {
  if (process.platform !== "darwin") throw new Error("Shell 需要 macOS sandbox-exec");
  signal.throwIfAborted();
  const policy = write ? profile + '\n(allow file-write* (subpath (param "PROJECT")))' : profile;
  const proc = spawn("/usr/bin/sandbox-exec", [
    "-D", "PROJECT=" + root, "-p", policy, "/bin/bash", "--noprofile", "--norc", "-c", command,
  ], { cwd: root, env: { PATH: "/usr/bin:/bin" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  return new Promise((resolve, reject) => {
    const output: Buffer[] = [];
    let size = 0;
    function stop() {
      if (!proc.pid) return;
      try { process.kill(-proc.pid, "SIGKILL"); } catch { /* 进程组已经退出 */ }
    }
    const abort = () => { stop(); reject(new Error("Shell 已中止")); };
    const timer = setTimeout(() => { stop(); reject(new Error("Shell 超时")); }, 30000);
    signal.addEventListener("abort", abort, { once: true });
    function collect(chunk: Buffer) {
      if ((size += chunk.length) > 64000) {
        stop();
        reject(new Error("Shell 输出过长"));
      } else output.push(chunk);
    }
    proc.stdout.on("data", collect);
    proc.stderr.on("data", collect);
    proc.once("error", reject);
    proc.once("exit", stop);
    proc.once("close", (code, terminated) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      resolve({ code, terminated, output: Buffer.concat(output).toString("utf8") });
    });
  });
}
