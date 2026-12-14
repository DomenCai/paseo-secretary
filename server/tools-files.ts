import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, opendirSync,
  readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import type { Store } from "./contracts.ts";

const maxBytes = 1024 * 1024;
const markdown = /\.md$/i;
const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });

function directory(path: string) {
  if (!isAbsolute(path) || !stat(path)?.isDirectory() || realpathSync.native(path) !== resolve(path)) {
    throw new Error("目录不存在或含符号链接");
  }
  return resolve(path);
}

export function memoryRoot(store: Store, id: string) {
  const path = join(directory(store.dir(id)), "memory");
  if (!stat(path)) mkdirSync(path, { mode: 0o700 });
  return directory(path);
}

function inside(parent: string, child: string) {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

export function projectRoot(store: Store, id: string, path: string) {
  const root = directory(path);
  const privateDir = realpathSync.native(dirname(store.dir(id)));
  if (inside(privateDir, root) || inside(root, privateDir)) throw new Error("项目与秘书私有目录重叠");
  return root;
}

export function filePath(root: string, path: string, memory: boolean, create = false) {
  const parts = path.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || /[\\:\0]/.test(part))) {
    throw new Error("请使用目录内的相对路径");
  }
  if (memory && !markdown.test(path)) throw new Error("记忆仅支持 Markdown 文件");
  const name = parts.pop()!;
  for (const part of parts) {
    root = join(root, part);
    if (create && !stat(root)) mkdirSync(root, { mode: 0o700 });
    if (!stat(root)?.isDirectory()) throw new Error("子目录不存在或含链接");
  }
  return join(root, name);
}

function readText(path: string) {
  const file = stat(path);
  if (!file?.isFile() || file.nlink !== 1) throw new Error("只能读取普通文件，不支持链接");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const current = fstatSync(fd);
    if (current.ino !== file.ino || current.dev !== file.dev || current.nlink !== 1 ||
        realpathSync.native(path) !== path) throw new Error("读取时文件路径已改变");
    if (current.size > maxBytes) throw new Error("文件超过 1 MiB");
    const bytes = readFileSync(fd);
    if (bytes.includes(0)) throw new Error("不支持二进制文件");
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } finally {
    closeSync(fd);
  }
}

export function readMemoryIndex(store: Store, id: string) {
  const path = join(memoryRoot(store, id), "MEMORY.md");
  return stat(path) ? readText(path) : "";
}

export function read(root: string, path: string, memory: boolean, offset = 0) {
  const text = readText(filePath(root, path, memory));
  // 为 API 工具结果的 JSON 转义和分页字段留出空间。
  const content = text.slice(offset, offset + 12000);
  return { nextOffset: offset + content.length < text.length ? offset + content.length : null, content };
}

function checkSize(content: string) {
  if (Buffer.byteLength(content) > maxBytes) throw new Error("文件超过 1 MiB");
}

export function create(root: string, path: string, memory: boolean, content: string) {
  checkSize(content);
  writeFileSync(filePath(root, path, memory, true), content, { flag: "wx", mode: 0o600 });
  return { created: path };
}

export function edit(root: string, path: string, memory: boolean, oldText: string, newText: string) {
  const target = filePath(root, path, memory);
  const before = readText(target);
  const index = before.indexOf(oldText);
  if (index === -1 || index !== before.lastIndexOf(oldText)) throw new Error("待替换文本必须恰好匹配一次");
  const after = before.slice(0, index) + newText + before.slice(index + oldText.length);
  checkSize(after);
  const tmp = join(dirname(target), "." + randomUUID());
  writeFileSync(tmp, after, { flag: "wx", mode: stat(target)!.mode & 0o777 });
  try {
    if (readText(target) !== before) throw new Error("文件已改变，请重新读取");
    renameSync(tmp, target);
  } finally {
    if (stat(tmp)) unlinkSync(tmp);
  }
  return { edited: path };
}

export function removeMemory(root: string, path: string) {
  const target = filePath(root, path, true);
  const file = stat(target);
  if (!file?.isFile() || file.nlink !== 1) throw new Error("只能删除普通记忆文件");
  unlinkSync(target);
  return { deleted: path };
}

// 限制单轮目录遍历、读取量和返回内容，避免在大项目里长时间占用宿主。
// 自动读取只覆盖普通项目文件，隐藏目录、依赖、常见凭据文件留给原生审批。
export function ordinaryPath(path: string) {
  return path.split("/").every(part =>
    !/^(?:\.|node_modules$|id_(?:rsa|ed25519|ecdsa)$|(?:credentials|secrets?)(?:\.|$))|\.(?:pem|key|p12|pfx|jks)$/i.test(part));
}

export function search(root: string, memory: boolean, query?: string, prefix?: string, ordinaryOnly = false) {
  const result = { files: [] as string[], matches: [] as { path: string; line: number; text: string }[],
    truncated: false, skipped: 0 };
  const needle = query?.toLowerCase();
  const dirs = [prefix ? filePath(root, prefix, false) : root];
  let remaining = 5000, bytes = 16 * maxBytes;
  while (dirs.length && !result.truncated) {
    const dir = opendirSync(directory(dirs.pop()!));
    try {
      for (let entry; (entry = dir.readSync());) {
        if (--remaining < 0) { result.truncated = true; break; }
        if (ordinaryOnly && !ordinaryPath(entry.name)) continue;
        const path = join(dir.path, entry.name);
        if (entry.isDirectory()) {
          if (memory || ![".git", "node_modules"].includes(entry.name)) dirs.push(path);
          continue;
        }
        if (!entry.isFile() || (memory && !markdown.test(entry.name))) continue;
        const file = stat(path);
        if (!file?.isFile() || file.nlink !== 1) continue;
        const name = relative(root, path);
        if (!needle) {
          result.files.push(name);
          if (result.files.length >= 200) { result.truncated = true; break; }
          continue;
        }
        if (file.size > maxBytes) { result.skipped++; continue; }
        if ((bytes -= file.size) < 0) { result.truncated = true; break; }
        let text;
        try { text = readText(path); } catch { result.skipped++; continue; }
        let line = 0;
        for (const value of text.split("\n")) {
          line++;
          const found = value.toLowerCase().indexOf(needle);
          if (found === -1) continue;
          result.matches.push({ path: name, line, text: value.slice(Math.max(0, found - 100), found + 300) });
          if (result.matches.length >= 50) { result.truncated = true; break; }
        }
        if (result.truncated) break;
      }
    } finally {
      dir.closeSync();
    }
  }
  return result;
}
