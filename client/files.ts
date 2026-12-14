import { Platform } from "react-native";
import type { T } from "./messages";
import type { Attachment } from "./model";

export const MAX_ATTACHMENTS = 5;
// 契约限制 base64 不超过 8,000,000 字符，对应原始文件 6,000,000 字节。
const MAX_BYTES = 6_000_000;

// 插件 SDK 没有跨平台文件选择接口，附件目前只在 Web/桌面端通过浏览器文件框读取。
type Dom = {
  document?: { createElement(tag: "input"): FileInput };
  FileReader?: new () => Reader;
};
type FileLike = { name: string; type: string; size: number };
type FileInput = { type: string; multiple: boolean; files: ArrayLike<FileLike> | null; onchange: (() => void) | null; click(): void };
type Reader = { result: unknown; onload: (() => void) | null; onerror: (() => void) | null; readAsDataURL(file: FileLike): void };

const dom = () => globalThis as unknown as Dom;

export function canPickFiles() {
  return Platform.OS === "web" && typeof dom().document?.createElement === "function" && !!dom().FileReader;
}

// 读取前先按数量和 File.size 检查，超限的文件一个字节都不读，避免内存暴涨。
export function pickFiles(remaining: number, t: T): Promise<Attachment[]> {
  const { document } = dom();
  return new Promise((resolve, reject) => {
    const input = document!.createElement("input");
    input.type = "file";
    input.multiple = remaining > 1;
    input.onchange = () => readFiles(Array.from(input.files ?? []), remaining, t).then(resolve, reject);
    input.click();
  });
}

// 粘贴板里的文件（截图、复制的图片等）；纯文本粘贴返回空数组，交给输入框默认处理。
export function pastedFiles(event: { clipboardData?: { files?: ArrayLike<FileLike> } | null }): FileLike[] {
  return canPickFiles() ? Array.from(event.clipboardData?.files ?? []) : [];
}

export async function readFiles(files: FileLike[], remaining: number, t: T): Promise<Attachment[]> {
  if (files.length > remaining) throw new Error(t("files.tooMany", { remaining, count: files.length }));
  const big = files.find((f) => !(f.size <= MAX_BYTES));
  if (big) throw new Error(t("files.tooLarge", { name: big.name }));
  const empty = files.find((f) => f.size === 0);
  if (empty) throw new Error(t("files.empty", { name: empty.name }));
  return Promise.all(files.map((file) => read(file, t)));
}

function read(file: FileLike, t: T): Promise<Attachment> {
  const Reader = dom().FileReader!;
  return new Promise((resolve, reject) => {
    const reader = new Reader();
    reader.onerror = () => reject(new Error(t("files.unreadable", { name: file.name })));
    reader.onload = () => {
      const url = String(reader.result ?? "");
      const base64 = url.slice(url.indexOf(",") + 1);
      if (!base64) return reject(new Error(t("files.empty", { name: file.name })));
      resolve({ name: file.name.slice(0, 512) || "attachment", mime: file.type || "application/octet-stream", base64 });
    };
    reader.readAsDataURL(file);
  });
}
