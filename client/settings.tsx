import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { nativeUnsupported, rpc, type Detail, type Project, type Secretary, type Settings } from "../shared/secretary";
import { useCall } from "./data";
import { useT, type T } from "./messages";
import { deadlocks, errorText, formatTime, newSettings, type Model } from "./model";
import {
  ApiPermissionFields, cleanModel, CodingAdvancedFields, hasAnyKey, modelError,
  ModelEditor, useCodingCatalog, type KeyState, type SavedKey,
} from "./model-editor";
import { ProposalCard } from "./tasks";
import { alpha, Button, Card, Check, Collapsible, Field, Input, Label, Notice, Page, Segmented, useEnv } from "./ui";

function toSettings(s: Secretary): Settings {
  const { id: _id, revision: _revision, hasKey: _hasKey, ...settings } = s;
  return settings;
}

function intError(text: string, min: number, max: number, t: T) {
  if (!/^\d+$/.test(text.trim())) return t("settings.integer");
  const n = Number(text);
  return n < min || n > max ? t("settings.range", { min, max }) : "";
}

// 设置页：读取与聊天相同的有效配置，保存时带 revision，冲突时如实提示，不覆盖他处的改动。
export function SettingsView({ detail }: { detail: Detail }) {
  const { compact, go } = useEnv();
  const { t, locale } = useT();
  const save = useCall(rpc.save);
  const secretary = detail.secretary;
  const [base, setBase] = useState(secretary);
  const [form, setForm] = useState(() => toSettings(secretary));
  const [numbers, setNumbers] = useState(() => numbersOf(secretary));
  const [keys, setKeys] = useState<KeyState>({ apiKey: "" });
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok?: string; error?: string }>({});

  const outdated = secretary.revision > base.revision;
  const lock = useRef(false);
  const changes = detail.proposals.filter((p) => p.state === "pending" || p.state === "accepted").reverse();
  const savedKey: SavedKey = base.hasKey && base.model.kind === "api"
    ? { protocol: base.model.protocol, baseUrl: base.model.baseUrl } : undefined;
  const dirty = JSON.stringify(form) !== JSON.stringify(toSettings(base))
    || JSON.stringify(numbers) !== JSON.stringify(numbersOf(base)) || !!keys.apiKey || !!keys.piProvider;
  const errors = {
    name: form.name.trim() ? "" : t("settings.nameRequired"),
    model: modelError(form.model, hasAnyKey(savedKey, form.model, keys), t),
    idleHours: intError(numbers.idleHours, 0, 8760, t),
    archiveHours: intError(numbers.archiveHours, 0, 8760, t),
    maxRounds: intError(numbers.maxRounds, 1, 20, t),
  };
  const invalid = Object.values(errors).some(Boolean);

  useEffect(() => {
    if (outdated && !dirty) reset(secretary);
  }, [outdated, dirty, secretary]);

  function reset(next: Secretary) {
    setBase(next);
    setForm(toSettings(next));
    setNumbers(numbersOf(next));
    setKeys({ apiKey: "" });
  }

  const patch = (change: Partial<Settings>) => {
    setForm({ ...form, ...change });
    setResult({});
  };

  const catalog = useCodingCatalog(form.model, model => patch({ model }));

  async function submit() {
    if (invalid || outdated || lock.current) return;
    lock.current = true;
    setSaving(true);
    setResult({});
    try {
      const settings: Settings = {
        ...form,
        name: form.name.trim(),
        model: cleanModel(form.model),
        idleHours: Number(numbers.idleHours),
        archiveHours: Number(numbers.archiveHours),
        maxRounds: Number(numbers.maxRounds),
      };
      const apiKey = form.model.kind === "api" && keys.apiKey.trim() ? keys.apiKey.trim() : undefined;
      const piProvider = form.model.kind === "api" && !apiKey ? keys.piProvider : undefined;
      const saved = await save({
        id: secretary.id,
        revision: base.revision,
        settings,
        ...(apiKey ? { apiKey } : {}),
        ...(piProvider ? { piProvider } : {}),
      });
      reset(saved);
      setResult({ ok: t("settings.saved") });
    } catch (e) {
      setResult({ error: t("settings.saveFailed", { message: errorText(e, t) }) });
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return (
    <Page>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Button kind="ghost" iconOnly icon="ArrowLeft" label={t("settings.back")} onPress={() => go({ id: secretary.id })} />
        <View style={{ flex: 1 }}>
          <Label tone="fg" size="xl" bold>{t("settings.title", { name: secretary.name })}</Label>
        </View>
      </View>
      {outdated && (
        <Notice
          tone="warning"
          text={t("settings.outdated")}
          action={<Button size="sm" label={t("settings.loadLatest")} onPress={() => { reset(secretary); setResult({}); }} />}
        />
      )}

      <Group title={t("settings.basics")}>
        <Field label={t("field.name")} error={errors.name}>
          <Input label={t("field.name")} value={form.name} maxLength={80} onChangeText={(name) => patch({ name })} />
        </Field>
        <Field label={t("field.avatar")} hint={t("settings.avatarHint")}>
          <Input label={t("field.avatar")} value={form.avatar} maxLength={8} onChangeText={(avatar) => patch({ avatar })} />
        </Field>
        <Field label={t("field.description")} hint={t("settings.descriptionHint")}>
          <Input label={t("field.description")} value={form.description} multiline onChangeText={(description) => patch({ description })} />
        </Field>
      </Group>

      <Group title={t("settings.model")}>
        <ModelEditor
          full
          catalog={catalog}
          value={form.model}
          onChange={(model: Model) => patch({ model })}
          keys={keys}
          setKeys={(k) => { setKeys(k); setResult({}); }}
          savedKey={savedKey}
        />
        {errors.model && <Label tone="danger">{errors.model}</Label>}
      </Group>

      <Group title={t("settings.projects")}>
        <Projects value={form.projects} onChange={(projects) => patch({ projects })} />
      </Group>

      <Group title={t("settings.preferences")}>
        <Field label={t("field.preferences")} hint={t("settings.preferencesHint")}>
          <Input label={t("field.preferences")} value={form.preferences} multiline style={{ minHeight: 112 }} onChangeText={(preferences) => patch({ preferences })} />
        </Field>
        {(form.temporaryPreferences?.length ?? 0) > 0 && (
          <Field label={t("settings.temporary")} hint={t("settings.temporaryHint")}>
            <View style={{ gap: 8 }}>
              {form.temporaryPreferences!.map((p, i) => {
                const project = p.projectId ? form.projects.find((x) => x.id === p.projectId)?.name ?? p.projectId : "";
                const expired = p.expiresAt <= Date.now();
                return (
                  <Card key={i} style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 12 }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Label tone="fg" size="base">{p.text}</Label>
                      <Label>
                        {`${project ? `${project} · ` : ""}${expired ? t("settings.expired") : t("settings.until", { time: formatTime(p.expiresAt, locale) })}`}
                      </Label>
                    </View>
                    <Button
                      kind="ghost"
                      size="sm"
                      iconOnly
                      icon="Trash2"
                      label={t("settings.removeTemporary", { text: p.text })}
                      onPress={() => patch({ temporaryPreferences: form.temporaryPreferences!.filter((_, j) => j !== i) })}
                    />
                  </Card>
                );
              })}
            </View>
          </Field>
        )}
        <Field label={t("field.maxRounds")} error={errors.maxRounds} hint={t("settings.maxRoundsHint")}>
          <Input
            label={t("field.maxRounds")}
            value={numbers.maxRounds}
            keyboardType="number-pad"
            style={{ maxWidth: 120 }}
            onChangeText={(maxRounds) => { setNumbers({ ...numbers, maxRounds }); setResult({}); }}
          />
        </Field>
        <Field label={t("settings.deadlock")}>
          <Segmented
            label={t("settings.deadlock")}
            value={form.deadlock}
            options={deadlocks.map((id) => ({ id, label: t(`deadlock.${id}`) }))}
            onChange={(deadlock) => patch({ deadlock })}
          />
        </Field>
        {form.deadlock === "instruction" && (
          <Field label={t("settings.instruction")}>
            <Input label={t("settings.instruction")} value={form.instruction} multiline onChangeText={(instruction) => patch({ instruction })} />
          </Field>
        )}
      </Group>

      {changes.length > 0 && (
        <Group title={t("settings.chatChanges")}>
          <Label>{t("settings.chatChangesHint")}</Label>
          {changes.map((p) => <ProposalCard key={p.id} proposal={p} secretaryId={secretary.id} revision={secretary.revision} />)}
        </Group>
      )}

      <Group title={t("settings.session")}>
        <Field label={t("settings.idleHours")} error={errors.idleHours} hint={t("settings.idleHint")}>
          <Input
            label={t("settings.idleHours")}
            value={numbers.idleHours}
            keyboardType="number-pad"
            style={{ maxWidth: 120 }}
            onChangeText={(idleHours) => { setNumbers({ ...numbers, idleHours }); setResult({}); }}
          />
        </Field>
        <Field label={t("settings.archiveHours")} error={errors.archiveHours} hint={t("settings.archiveHint")}>
          <Input
            label={t("settings.archiveHours")}
            value={numbers.archiveHours}
            keyboardType="number-pad"
            style={{ maxWidth: 120 }}
            onChangeText={(archiveHours) => { setNumbers({ ...numbers, archiveHours }); setResult({}); }}
          />
        </Field>
      </Group>

      <View style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: 10, paddingBottom: 28 }}>
        <Button kind="primary" icon="Save" label={t("settings.saveSettings")} busy={saving} disabled={!dirty || invalid || outdated} onPress={submit} />
        {dirty && !saving && <Button kind="ghost" icon="RotateCcw" label={t("settings.discard")} onPress={() => { reset(base); setResult({}); }} />}
        {result.ok && <Label tone="success">{result.ok}</Label>}
        {result.error && <Label tone="danger">{result.error}</Label>}
        {!result.ok && !result.error && invalid && <Label tone="danger">{t("settings.fixFields")}</Label>}
      </View>
    </Page>
  );
}

function numbersOf(s: Settings) {
  return { idleHours: String(s.idleHours), archiveHours: String(s.archiveHours), maxRounds: String(s.maxRounds) };
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const { theme } = useEnv();
  return (
    <View style={{ gap: 14, paddingTop: 18, borderTopWidth: 1, borderTopColor: alpha(theme.colors.border, 0.55) }}>
      <Label tone="fg" size="lg" bold>{title}</Label>
      {children}
    </View>
  );
}

type Linked = Settings["projects"][number];

function Projects({ value, onChange, compact }: { value: Linked[]; onChange(projects: Linked[]): void; compact?: boolean }) {
  const { t } = useT();
  const list = useCall(rpc.projects);
  const add = useCall(rpc.addProject);
  const [catalog, setCatalog] = useState<Project[]>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [path, setPath] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string>();

  useEffect(() => {
    let alive = true;
    setError(undefined);
    list({}).then((p) => alive && setCatalog(p), (e) => alive && setError(errorText(e, t)));
    return () => {
      alive = false;
    };
  }, [list, attempt]);

  const selected = new Map(value.map((p) => [p.id, p]));
  const all = [...(catalog ?? []), ...value.filter((p) => !catalog?.some((c) => c.id === p.id))];

  const toggle = (project: Project, on: boolean) => onChange(on
    ? [...value, { id: project.id, name: project.name, path: project.path, description: "", preferences: "" }]
    : value.filter((p) => p.id !== project.id));
  const update = (id: string, change: Partial<Linked>) => onChange(value.map((p) => (p.id === id ? { ...p, ...change } : p)));

  async function addPath() {
    const target = path.trim();
    if (!target || adding) return;
    setAdding(true);
    setAddError(undefined);
    try {
      const project = await add({ path: target });
      setCatalog((c) => (c?.some((p) => p.id === project.id) ? c : [...(c ?? []), project]));
      if (!selected.has(project.id)) toggle(project, true);
      setPath("");
    } catch (e) {
      setAddError(t("projects.addFailed", { message: errorText(e, t) }));
    } finally {
      setAdding(false);
    }
  }

  return (
    <View style={{ gap: 8 }}>
      {!compact && <Label>{t("projects.intro")}</Label>}
      {error && (
        <Notice
          text={t("projects.loadFailed", { message: error })}
          action={<Button size="sm" kind="ghost" label={t("common.retry")} onPress={() => setAttempt(attempt + 1)} />}
        />
      )}
      {!catalog && !error && <Label>{t("projects.loading")}</Label>}
      {catalog && all.length === 0 && <Label>{t("projects.empty")}</Label>}
      {all.map((project) => {
        const linked = selected.get(project.id);
        return (
          <View key={project.id} style={{ gap: 6 }}>
            <Check label={project.name} detail={project.path} value={!!linked} onChange={(on) => toggle(project, on)} />
            {!compact && linked && (
              <View style={{ gap: 6, paddingLeft: 28 }}>
                <Input
                  label={t("projects.description", { name: project.name })}
                  placeholder={t("projects.descriptionPlaceholder")}
                  value={linked.description}
                  multiline
                  onChangeText={(description) => update(project.id, { description })}
                />
                <Input
                  label={t("projects.preferences", { name: project.name })}
                  placeholder={t("projects.preferencesPlaceholder")}
                  value={linked.preferences}
                  multiline
                  onChangeText={(preferences) => update(project.id, { preferences })}
                />
              </View>
            )}
          </View>
        );
      })}
      <Field label={t("projects.addLabel")} error={addError} hint={compact ? undefined : t("projects.addHint")}>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <View style={{ flex: 1 }}>
            <Input
              label={t("projects.folder")}
              value={path}
              placeholder="/Users/me/code/project"
              autoCapitalize="none"
              autoCorrect={false}
              onChangeText={(p) => { setPath(p); setAddError(undefined); }}
              onSubmitEditing={addPath}
            />
          </View>
          <Button icon="FolderPlus" label={t("common.add")} busy={adding} disabled={!path.trim()} onPress={addPath} />
        </View>
      </Field>
    </View>
  );
}

// 简化首次创建：优先可用 Coding Agent 与推荐权限模式，加入可选项目，其余折叠至进阶设置。
export function CreateSecretary({ intro }: { intro?: boolean }) {
  const { go } = useEnv();
  const { t } = useT();
  const save = useCall(rpc.save);

  const [name, setName] = useState("");
  const [model, setModel] = useState<Model>({ kind: "coding", provider: "", model: "" });
  const [projects, setProjects] = useState<Linked[]>([]);
  const [keys, setKeys] = useState<KeyState>({ apiKey: "" });
  // 进阶字段（默认折叠）
  const [avatar, setAvatar] = useState("");
  const [description, setDescription] = useState("");
  const [preferences, setPreferences] = useState("");
  const [numbers, setNumbers] = useState({ idleHours: "24", archiveHours: "72", maxRounds: "3" });
  const [deadlock, setDeadlock] = useState<Settings["deadlock"]>("ask");
  const [instruction, setInstruction] = useState("");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const lock = useRef(false);

  const catalog = useCodingCatalog(model, (m) => { setModel(m); setError(undefined); }, { autoSelectDefault: true });

  const numErrors = {
    idleHours: intError(numbers.idleHours, 0, 8760, t),
    archiveHours: intError(numbers.archiveHours, 0, 8760, t),
    maxRounds: intError(numbers.maxRounds, 1, 20, t),
  };
  const problem = !name.trim()
    ? t("settings.nameRequired")
    : modelError(model, hasAnyKey(undefined, model, keys), t)
      || numErrors.idleHours
      || numErrors.archiveHours
      || numErrors.maxRounds;

  async function submit() {
    if (problem || lock.current) return;
    lock.current = true;
    setSaving(true);
    setError(undefined);
    try {
      const apiKey = model.kind === "api" && keys.apiKey.trim() ? keys.apiKey.trim() : undefined;
      const piProvider = model.kind === "api" && !apiKey ? keys.piProvider : undefined;
      const created = await save({
        settings: newSettings(name, cleanModel(model), {
          avatar,
          description,
          projects,
          preferences,
          idleHours: Number(numbers.idleHours),
          archiveHours: Number(numbers.archiveHours),
          maxRounds: Number(numbers.maxRounds),
          deadlock,
          instruction,
        }),
        ...(apiKey ? { apiKey } : {}),
        ...(piProvider ? { piProvider } : {}),
      });
      go({ id: created.id });
    } catch (e) {
      setError(t("create.failed", { message: errorText(e, t) }));
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  return (
    <Page>
      <View style={{ gap: 6 }}>
        <Label tone="fg" size="xl" bold>{t(intro ? "create.titleFirst" : "create.title")}</Label>
        <Label size="base">{t(intro ? "create.introFirst" : "create.intro")}</Label>
      </View>

      <Card style={{ gap: 16, padding: 18 }}>
        <Field label={t("field.name")}>
          <Input
            label={t("field.name")}
            value={name}
            maxLength={80}
            placeholder={t("create.namePlaceholder")}
            onChangeText={(v) => { setName(v); setError(undefined); }}
            onSubmitEditing={submit}
          />
        </Field>
        <ModelEditor
          value={model}
          onChange={(m) => { setModel(m); setError(undefined); }}
          keys={keys}
          setKeys={setKeys}
          catalog={catalog}
        />
      </Card>

      <Card style={{ gap: 10, padding: 18 }}>
        <View style={{ gap: 2 }}>
          <Label tone="fg" size="base" bold>{t("create.projectsTitle")}</Label>
          <Label>{t("create.projectsHint")}</Label>
        </View>
        <Projects value={projects} onChange={setProjects} compact />
      </Card>

      <Card style={{ padding: 16 }}>
        <Collapsible title={t("create.advanced")} subtitle={t("create.advancedHint")} initiallyOpen={false}>
          {model.kind === "coding" && model.model && !nativeUnsupported.has(model.provider) && (
            <CodingAdvancedFields value={model} onChange={(m) => setModel(m)} models={catalog.models.data} />
          )}
          {model.kind === "api" && <ApiPermissionFields value={model} onChange={(m) => setModel(m)} />}
          <Field label={t("field.avatar")} hint={t("settings.avatarHint")}>
            <Input label={t("field.avatar")} value={avatar} maxLength={8} onChangeText={setAvatar} />
          </Field>
          <Field label={t("field.description")} hint={t("settings.descriptionHint")}>
            <Input label={t("field.description")} value={description} multiline onChangeText={setDescription} />
          </Field>
          <Field label={t("field.preferences")} hint={t("settings.preferencesHint")}>
            <Input label={t("field.preferences")} value={preferences} multiline onChangeText={setPreferences} />
          </Field>
          <Field label={t("field.maxRounds")} error={numErrors.maxRounds} hint={t("settings.maxRoundsHint")}>
            <Input
              label={t("field.maxRounds")}
              value={numbers.maxRounds}
              keyboardType="number-pad"
              style={{ maxWidth: 120 }}
              onChangeText={(maxRounds) => setNumbers({ ...numbers, maxRounds })}
            />
          </Field>
          <Field label={t("settings.deadlock")}>
            <Segmented<Settings["deadlock"]>
              label={t("settings.deadlock")}
              value={deadlock}
              options={deadlocks.map((id) => ({ id, label: t(`deadlock.${id}`) }))}
              onChange={(next) => setDeadlock(next)}
            />
          </Field>
          {deadlock === "instruction" && (
            <Field label={t("settings.instruction")}>
              <Input label={t("settings.instruction")} value={instruction} multiline onChangeText={setInstruction} />
            </Field>
          )}
          <Field label={t("settings.idleHours")} error={numErrors.idleHours} hint={t("settings.idleHint")}>
            <Input
              label={t("settings.idleHours")}
              value={numbers.idleHours}
              keyboardType="number-pad"
              style={{ maxWidth: 120 }}
              onChangeText={(idleHours) => setNumbers({ ...numbers, idleHours })}
            />
          </Field>
          <Field label={t("settings.archiveHours")} error={numErrors.archiveHours} hint={t("settings.archiveHint")}>
            <Input
              label={t("settings.archiveHours")}
              value={numbers.archiveHours}
              keyboardType="number-pad"
              style={{ maxWidth: 120 }}
              onChangeText={(archiveHours) => setNumbers({ ...numbers, archiveHours })}
            />
          </Field>
        </Collapsible>
      </Card>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap", paddingBottom: 24 }}>
        <Button kind="primary" icon="Plus" label={t("create.submit")} busy={saving} disabled={!!problem} onPress={submit} />
        {error ? <Label tone="danger">{error}</Label> : name.trim() && problem ? <Label>{problem}</Label> : null}
      </View>
    </Page>
  );
}
