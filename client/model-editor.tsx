import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { nativeUnsupported, rpc, type Models, type Option, type PiModel } from "../shared/secretary";
import { useCall } from "./data";
import { useT, type T } from "./messages";
import { emptyApi, emptyCoding, errorText, protocols, type Model } from "./model";
import { Button, Check, Field, Input, Label, Notice, Picker, Segmented, Select } from "./ui";

export interface KeyState {
  apiKey: string;
  piProvider?: string;
}

// 已保存密钥对应的地址与协议；服务端只在两者都不变时沿用旧密钥。
export type SavedKey = { protocol: string; baseUrl: string } | undefined;
export function keyKept(saved: SavedKey, model: Model) {
  return !!saved && model.kind === "api" && saved.protocol === model.protocol && saved.baseUrl === model.baseUrl.trim();
}
export function hasAnyKey(saved: SavedKey, model: Model, keys: KeyState) {
  return keyKept(saved, model) || !!keys.apiKey.trim() || !!keys.piProvider;
}

// 与服务端一致：localhost、[::1] 和 127.x.x.x 视为本机，可用 HTTP 且不要求密钥。
function isLocal(url: string) {
  const host = /^https?:\/\/(\[[^\]]+\]|[^/:?#]+)/i.exec(url.trim())?.[1]?.toLowerCase() ?? "";
  return host === "localhost" || host === "[::1]" || /^127(\.\d+){3}$/.test(host);
}

// 模型校验：返回第一条错误，空字符串表示可以保存。hasKey 表示已保存、新填或将从 PI 导入密钥。
export function modelError(model: Model, hasKey: boolean, t: T) {
  if (model.kind === "coding") {
    if (!model.provider) return t("validation.chooseProvider");
    if (nativeUnsupported.has(model.provider)) return t("validation.unsupported", { provider: model.provider });
    if (!model.model) return t("validation.chooseModel");
    return "";
  }
  const url = model.baseUrl.trim();
  if (!/^https?:\/\/\S+$/.test(url)) return t("validation.baseUrl");
  if (/[?#]/.test(url) || /^https?:\/\/[^/]*@/.test(url)) return t("validation.baseUrlParts");
  if (!model.model.trim()) return t("validation.modelId");
  if (!isLocal(model.baseUrl)) {
    if (!/^https:/i.test(model.baseUrl.trim())) return t("validation.https");
    if (!hasKey) return t("validation.key");
  }
  return "";
}

export function cleanModel(model: Model): Model {
  if (model.kind === "coding") {
    const { mode, thinking, ...rest } = model;
    return { ...rest, ...(mode ? { mode } : {}), ...(thinking ? { thinking } : {}) };
  }
  return { ...model, baseUrl: model.baseUrl.trim(), model: model.model.trim() };
}

function useLoad<V>(load: () => Promise<V>, deps: unknown[], enabled = true) {
  const { t } = useT();
  const [state, setState] = useState<{ data?: V; error?: string; loading: boolean }>({ loading: enabled });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setState({ loading: true });
    load().then(
      (data) => alive && setState({ data, loading: false }),
      (e) => alive && setState({ error: errorText(e, t), loading: false }),
    );
    return () => {
      alive = false;
    };
  }, [...deps, enabled, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

export function ModelEditor({ value, onChange, keys, setKeys, savedKey, full }: {
  value: Model; onChange(model: Model): void; keys: KeyState; setKeys(keys: KeyState): void;
  savedKey?: SavedKey; full?: boolean;
}) {
  // 切换方式时保留另一种方式已填写的内容，切回来不用重填。
  const { t } = useT();
  const other = useRef<Record<Model["kind"], Model>>({ coding: emptyCoding, api: emptyApi });
  other.current[value.kind] = value;
  return (
    <View style={{ gap: 14 }}>
      <Field label={t("model.runMode")}>
        <Segmented
          label={t("model.runMode")}
          value={value.kind}
          options={[{ id: "coding", label: t("model.coding") }, { id: "api", label: t("model.api") }]}
          onChange={(kind) => kind !== value.kind && onChange(other.current[kind])}
        />
      </Field>
      {value.kind === "coding" && nativeUnsupported.has(value.provider) && (
        <Notice tone="warning"
          text={t(value.provider === "pi" ? "model.piUnsupported" : "model.copilotUnsupported")}
          action={<Button label={t("model.useApi")} onPress={() => onChange(other.current.api)} />} />
      )}
      {value.kind === "coding"
        ? <CodingFields value={value} onChange={onChange} full={full} />
        : <ApiFields value={value} onChange={onChange} keys={keys} setKeys={setKeys} savedKey={savedKey} full={full} />}
    </View>
  );
}

function CodingFields({ value, onChange, full }: { value: Extract<Model, { kind: "coding" }>; onChange(m: Model): void; full?: boolean }) {
  const { t } = useT();
  const getProviders = useCall(rpc.providers);
  const getModels = useCall(rpc.models);
  // 依赖里带上调用函数，切换语言时重新读取。
  const providers = useLoad<Option[]>(() => getProviders({}), [getProviders]);
  const models = useLoad<Models>(() => getModels({ provider: value.provider }), [value.provider, getModels], !!value.provider && !nativeUnsupported.has(value.provider));
  const current = models.data?.models.find((m) => m.id === value.model);
  const none = { id: "", label: t("common.default") };

  return (
    <>
      <Field label={t("model.provider")} hint={t("model.providerHint")} error={providers.error && t("model.loadFailed", { message: providers.error })}>
        <Select label={t("model.provider")} value={value.provider} loading={providers.loading} error={providers.error}
          items={(providers.data ?? []).map((p) => (nativeUnsupported.has(p.id) ? { ...p, label: t("model.providerWorkerOnly", { label: p.label }) } : p))}
          empty={t("model.noProviders")}
          onChange={(provider) => provider !== value.provider && onChange({ kind: "coding", provider, model: "" })} />
      </Field>
      {value.provider && !nativeUnsupported.has(value.provider) && (
        <Field label={t("model.model")} error={models.error && t("model.loadFailed", { message: models.error })}>
          <Select label={t("model.model")} value={value.model} loading={models.loading} error={models.error}
            items={models.data?.models ?? []} empty={t("model.noModels")}
            onChange={(model) => onChange({ kind: "coding", provider: value.provider, model, ...(value.mode ? { mode: value.mode } : {}) })} />
        </Field>
      )}
      {models.error && <Button kind="ghost" label={t("model.reloadModels")} onPress={models.retry} />}
      {full && value.model && !nativeUnsupported.has(value.provider) && (
        <>
          {(models.data?.modes.length ?? 0) > 0 && (
            <Field label={t("model.mode")} hint={t("model.modeHint")}>
              <Select label={t("model.mode")} value={value.mode ?? ""} items={[none, ...models.data!.modes]}
                onChange={(mode) => onChange({ ...value, mode: mode || undefined })} />
            </Field>
          )}
          {(current?.thinking.length ?? 0) > 0 && (
            <Field label={t("model.thinking")}>
              <Select label={t("model.thinking")} value={value.thinking ?? ""} items={[none, ...current!.thinking]}
                onChange={(thinking) => onChange({ ...value, thinking: thinking || undefined })} />
            </Field>
          )}
        </>
      )}
    </>
  );
}

function ApiFields({ value, onChange, keys, setKeys, savedKey, full }: {
  value: Extract<Model, { kind: "api" }>; onChange(m: Model): void; keys: KeyState; setKeys(k: KeyState): void;
  savedKey?: SavedKey; full?: boolean;
}) {
  const kept = keyKept(savedKey, value);
  const { t } = useT();
  const getPi = useCall(rpc.piModels);
  const [pi, setPi] = useState<{ open: boolean; items?: PiModel[]; error?: string; loading?: boolean }>({ open: false });

  async function openPi() {
    setPi({ open: false, loading: true });
    try {
      const items = await getPi({});
      setPi({ open: true, items });
    } catch (e) {
      setPi({ open: false, error: errorText(e, t) });
    }
  }

  function importPi(index: number) {
    const m = pi.items![index];
    // 权限开关保持当前值，导入只带模型来源和密钥。
    onChange({ kind: "api", protocol: m.protocol, baseUrl: m.baseUrl, model: m.model, shell: value.shell, write: value.write });
    setKeys({ apiKey: "", piProvider: m.provider });
    setPi({ open: false });
  }

  const endpoint = (patch: Partial<typeof value>) => {
    onChange({ ...value, ...patch });
    // PI 密钥绑定导入时的协议、地址和模型 ID，任何一项改动都要重新提供密钥。
    if (keys.piProvider) setKeys({ ...keys, piProvider: undefined });
  };

  const keyHint = keys.piProvider
    ? t("model.keyFromPi", { provider: keys.piProvider })
    : t(kept ? "model.keyKept" : savedKey ? "model.keyDropped" : "model.keyNone");

  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Button icon="Download" label={t("model.importPi")} busy={pi.loading} onPress={openPi} />
        {pi.error && <Label tone="danger">{t("model.piFailed", { message: pi.error })}</Label>}
      </View>
      <Picker
        title={t("model.importPiTitle")}
        open={pi.open}
        items={(pi.items ?? []).map((m, i) => ({ id: String(i), label: m.label || m.model, detail: `${m.provider} · ${t(`protocol.${m.protocol}`)} · ${m.model} · ${m.baseUrl}` }))}
        empty={t("model.piEmpty")}
        onClose={() => setPi({ open: false })}
        onPick={(id) => importPi(Number(id))}
      />
      <Field label={t("model.protocol")}>
        <Segmented label={t("model.protocol")} value={value.protocol}
          options={protocols.map((id) => ({ id, label: t(`protocol.${id}`) }))}
          onChange={(protocol) => endpoint({ protocol })} />
      </Field>
      <Field label={t("model.baseUrl")} hint={t("model.baseUrlHint")}>
        <Input label={t("model.baseUrl")} value={value.baseUrl} placeholder="https://api.example.com/v1" autoCapitalize="none" autoCorrect={false}
          onChangeText={(baseUrl) => endpoint({ baseUrl })} />
      </Field>
      <Field label={t("model.modelId")}>
        <Input label={t("model.modelId")} value={value.model} autoCapitalize="none" autoCorrect={false} onChangeText={(model) => endpoint({ model })} />
      </Field>
      <Field label={t("model.apiKey")} hint={keyHint}>
        <Input label={t("model.apiKey")} value={keys.apiKey} secureTextEntry autoCapitalize="none" autoCorrect={false}
          placeholder={t(kept ? "model.keySavedPlaceholder" : "model.keyPlaceholder")}
          onChangeText={(apiKey) => setKeys({ apiKey, piProvider: apiKey ? undefined : keys.piProvider })} />
      </Field>
      {full && (
        <Field label={t("model.permissions")} hint={t("model.permissionsHint")}>
          <Check label={t("model.allowWrite")} value={value.write} onChange={(write) => onChange({ ...value, write })} />
          <Check label={t("model.allowShell")} value={value.shell} onChange={(shell) => onChange({ ...value, shell })} />
        </Field>
      )}
    </>
  );
}
