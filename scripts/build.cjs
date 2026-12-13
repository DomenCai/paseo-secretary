const { mkdirSync, writeFileSync } = require("node:fs");

// 只调用桌面版自带的编译器，跳过插件安装、注册和 daemon 启动。
const app = process.resourcesPath + "/app.asar";
const { version } = require(app + "/package.json");
const { compileDirectoryPlugin } = require(
  app + "/node_modules/@getpaseo/server/dist/server/server/plugins/compiler-build.js",
);

async function build() {
  const { manifest, clientBundle, serverBundle } = await compileDirectoryPlugin(process.cwd(), version);
  if (!clientBundle || !serverBundle) throw new Error("Expected both client and server bundles");
  mkdirSync("dist", { recursive: true });
  writeFileSync("dist/client.js", clientBundle);
  writeFileSync("dist/server.js", serverBundle);
  console.log(`Built ${manifest.id} with Paseo ${version}`);
}

build().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
