import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from "react";
import { ArrowLeft, Database, Plus, RefreshCw } from './ui-kit/icons';
import type { TapdCommand } from "../../shared/tapd";
import { formatError } from "./workspace-ui";
import { Modal } from "./Modal";
import { Button } from "./ui-kit/Button";
import { Checkbox } from "./ui-kit/Checkbox";
import { Input } from "./ui-kit/Input";
import { Select } from "./ui-kit/Select";
import "./TapdSettings.css";

type Dialog =
  | { type: "bind"; id?: string }
  | { type: "rule"; id?: string }
  | { type: "import" }
  | { type: "disconnect"; id: string }
  | { type: "remove"; id: string }
  | { type: "webhook"; url: string; secret: string };
type View = NonNullable<Snapshot["workspace"]["tapd"]>;
const states = {
  queued: "等待导入",
  running: "正在导入",
  complete: "导入完成",
  failed: "导入失败",
};

export function TapdSettings({
  api,
  snapshot,
  back,
  openExcel,
}: {
  api: AssistantApi;
  snapshot: Snapshot;
  back: () => void;
  openExcel: () => void;
}) {
  const view = snapshot.workspace.tapd;
  const organization = snapshot.workspace.organizations.find(
    (org) => org.id === snapshot.workspace.organizationId,
  );
  const admin =
    organization?.role === "owner" || organization?.role === "admin";
  const spaces = snapshot.workspace.spaces.filter(
    (space) => space.role === "admin" && !space.archived,
  );
  const [dialog, setDialog] = useState<Dialog>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const open = (next: Dialog) => {
    setError("");
    setMessage("");
    setDialog(next);
  };
  const close = () => {
    if (!pending) {
      setError("");
      setDialog(undefined);
    }
  };
  async function run(command: TapdCommand, success: string, dismiss = false) {
    if (pending) return;
    setPending(true);
    setError("");
    setMessage("");
    try {
      const result = await api.workspaceCommand(command);
      if (command.type === "tapd.webhook") {
        if (!result.tapdWebhook) throw new Error("未收到 Webhook 配置。");
        setDialog({ type: "webhook", ...result.tapdWebhook });
      } else if (dismiss) setDialog(undefined);
      setMessage(success);
    } catch (reason) {
      setError(formatError(reason));
    } finally {
      setPending(false);
    }
  }
  const instances = view?.instances ?? [];
  const ready =
    admin &&
    !!view?.configured &&
    instances.some((item) => item.projects.length) &&
    spaces.length > 0;
  const spaceName = (id: string) =>
    snapshot.workspace.spaces.find((item) => item.id === id)?.name ?? id;
  return (
    <section className="tapd-page" aria-label="TAPD 集成">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="tapd-back"
        onClick={back}
      >
        <ArrowLeft size={15} />
        外部应用集成
      </Button>
      <div className="tapd-content">
        <header className="tapd-heading">
          <span className="tapd-icon">
            <Database size={23} />
          </span>
          <div>
            <h1>TAPD</h1>
            <p>将 TAPD 的需求与缺陷导入任务，并按需保持同步。</p>
          </div>
        </header>
        {!dialog && (error || message) && (
          <div className="tapd-feedback">
            {error && (
              <p className="team-error" role="alert" data-feedback="error">
                {error}
              </p>
            )}
            {message && <FeedbackNotice message={message} />}
          </div>
        )}
        <section className="tapd-section">
          <h2>连接</h2>
          <div className="tapd-card">
            <div className="tapd-card-title">
              <h3>绑定 TAPD 实例</h3>
              <p>
                每个绑定使用一套 TAPD API
                凭据；凭据加密保存，保存后不会再次显示。
              </p>
            </div>
            {!instances.length && (
              <div className="tapd-row">
                <p>
                  {!view?.configured
                    ? "请先配置安全凭据存储；团队服务需配置加密密钥。"
                    : "还没有绑定 TAPD 实例，绑定后可从项目导入。"}
                </p>
                {admin && (
                  <Button
                    type="button"
                    variant="mono"
                    size="sm"
                    disabled={!view?.configured || pending}
                    onClick={() => open({ type: "bind" })}
                  >
                    绑定 TAPD
                  </Button>
                )}
              </div>
            )}
            {instances.map((instance) => (
              <div className="tapd-row tapd-divider" key={instance.id}>
                <div>
                  <strong>{instance.label}</strong>
                  <p>
                    {instance.mode === "personal-token"
                      ? "个人令牌"
                      : `企业 ${instance.companyId}`}{" "}
                    · {instance.projects.length} 个项目
                  </p>
                </div>
                <div className="tapd-actions">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!admin || pending}
                    onClick={() =>
                      void run(
                        { type: "tapd.refresh", instanceId: instance.id },
                        "项目列表已刷新。",
                      )
                    }
                  >
                    <RefreshCw size={13} />
                    刷新
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!admin || pending}
                    onClick={() => open({ type: "bind", id: instance.id })}
                  >
                    更换凭据
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!admin || pending}
                    onClick={() =>
                      open({ type: "disconnect", id: instance.id })
                    }
                  >
                    断开
                  </Button>
                </div>
              </div>
            ))}
            {!!instances.length && admin && (
              <div className="tapd-row tapd-divider">
                <p>可绑定其他企业的 TAPD 实例。</p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!view?.configured || pending}
                  onClick={() => open({ type: "bind" })}
                >
                  <Plus size={14} />
                  添加实例
                </Button>
              </div>
            )}
          </div>
        </section>
        <section className="tapd-section">
          <h2>同步与导入</h2>
          <div className="tapd-card">
            <div className="tapd-row">
              <div>
                <h3>同步链路</h3>
                <p>
                  持续同步项目后续变动；可在新建时导入历史数据，也可稍后补导。双向同步会将任务更新及新增的需求或缺陷写入
                  TAPD。
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!ready || pending}
                onClick={() => open({ type: "rule" })}
              >
                <Plus size={14} />
                新建同步
              </Button>
            </div>
            {view?.rules.map((rule) => (
              <div
                className="tapd-row tapd-divider tapd-list-row"
                key={rule.id}
              >
                <div>
                  <strong>{rule.projectName}</strong>
                  <p>
                    {
                      instances.find((item) => item.id === rule.instanceId)
                        ?.label
                    }{" "}
                    · {spaceName(rule.spaceId)} ·{" "}
                    {rule.direction === "two-way"
                      ? "双向同步"
                      : rule.direction === "outbound"
                        ? "仅写入 TAPD"
                        : "仅从 TAPD 同步"}
                    {rule.lastRunAt
                      ? ` · 最近同步 ${new Date(rule.lastRunAt).toLocaleString()}`
                      : ""}
                  </p>
                  {rule.error && (
                    <p className="team-error" role="status" data-feedback="error">
                      {rule.error}
                    </p>
                  )}
                </div>
                <div className="tapd-actions">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!admin || pending}
                    onClick={() => open({ type: "rule", id: rule.id })}
                  >
                    编辑
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!admin || pending}
                    onClick={() =>
                      void run(
                        { type: "tapd.runRule", ruleId: rule.id },
                        "同步已排队。",
                      )
                    }
                  >
                    立即同步
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!admin || pending}
                    onClick={() =>
                      void run(
                        { type: "tapd.history", ruleId: rule.id },
                        "历史导入已排队。",
                      )
                    }
                  >
                    导入历史
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                      !admin ||
                      !view.webhookConfigured ||
                      pending ||
                      instances.find((item) => item.id === rule.instanceId)
                        ?.mode === "personal-token"
                    }
                    onClick={() =>
                      void run({ type: "tapd.webhook", ruleId: rule.id }, "")
                    }
                  >
                    Webhook
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={!admin || pending}
                    onClick={() => open({ type: "remove", id: rule.id })}
                  >
                    移除
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <div className="tapd-card">
            <div className="tapd-row">
              <div>
                <h3>需求与缺陷数据导入</h3>
                <p>
                  一次性导入 TAPD 项目，或选择导出的 Excel 文件；API
                  导入时也可开启同步。
                </p>
              </div>
              <div className="tapd-actions">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!ready || pending}
                  onClick={() => open({ type: "import" })}
                >
                  从 TAPD 导入
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={openExcel}
                >
                  导入 Excel
                </Button>
              </div>
            </div>
            {view?.imports.map((item) => (
              <div
                className="tapd-row tapd-divider tapd-list-row"
                key={item.id}
              >
                <div>
                  <strong>{item.projectName}</strong>
                  <p>
                    {spaceName(item.spaceId)} · {states[item.status]} · 新增{" "}
                    {item.imported}，更新 {item.updated}，跳过 {item.skipped}
                  </p>
                  {item.error && (
                    <p className="team-error" role="status" data-feedback="error">
                      {item.error}
                    </p>
                  )}
                </div>
                {item.status === "failed" && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!admin || pending}
                    onClick={() =>
                      void run(
                        { type: "tapd.retryImport", importId: item.id },
                        "导入已重新排队。",
                      )
                    }
                  >
                    重试
                  </Button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
      {dialog && (
        <TapdDialog
          key={JSON.stringify(dialog)}
          dialog={dialog}
          view={view}
          spaces={spaces}
          pending={pending}
          error={error}
          close={close}
          run={run}
          api={api}
        />
      )}
    </section>
  );
}

function TapdDialog({
  dialog,
  view,
  spaces,
  pending,
  error,
  close,
  run,
  api,
}: {
  dialog: Dialog;
  view?: View;
  spaces: Snapshot["workspace"]["spaces"];
  pending: boolean;
  error: string;
  close: () => void;
  run: (
    command: TapdCommand,
    message: string,
    dismiss?: boolean,
  ) => Promise<void>;
  api: AssistantApi;
}) {
  const current =
    dialog.type === "bind"
      ? view?.instances.find((item) => item.id === dialog.id)
      : undefined;
  const rule =
    dialog.type === "rule"
      ? view?.rules.find((item) => item.id === dialog.id)
      : undefined;
  const [label, setLabel] = useState(current?.label ?? "");
  const [mode, setMode] = useState<"account" | "personal-token">(
    current?.mode ?? "account",
  );
  const [token, setToken] = useState("");
  const [companyId, setCompanyId] = useState(current?.companyId ?? "");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [instanceId, setInstance] = useState(
    rule?.instanceId ??
      view?.instances.find((item) => item.projects.length)?.id ??
      "",
  );
  const instance = view?.instances.find((item) => item.id === instanceId);
  const [projectId, setProject] = useState(
    rule?.projectId ?? instance?.projects[0]?.id ?? "",
  );
  const [spaceId, setSpace] = useState(rule?.spaceId ?? spaces[0]?.id ?? "");
  const [direction, setDirection] = useState<
    "inbound" | "outbound" | "two-way"
  >(
    rule?.direction ??
      (instance?.mode === "personal-token" ? "outbound" : "inbound"),
  );
  const [history, setHistory] = useState(false);
  const [sync, setSync] = useState("none");
  const title =
    dialog.type === "bind"
      ? current
        ? "更换 TAPD 凭据"
        : "绑定 TAPD 实例"
      : dialog.type === "rule"
        ? rule
          ? "编辑同步"
          : "新建同步"
        : dialog.type === "import"
          ? "从 TAPD 导入"
          : dialog.type === "webhook"
            ? "Webhook 配置"
            : dialog.type === "remove"
              ? "移除同步链路"
              : "断开 TAPD 实例";
  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dialog.type === "bind")
      void run(
        mode === "personal-token"
          ? {
              type: "tapd.bind",
              mode,
              instanceId: dialog.id,
              label: label.trim(),
              token,
            }
          : {
              type: "tapd.bind",
              mode,
              instanceId: dialog.id,
              label: label.trim(),
              companyId: companyId.trim(),
              username: username.trim(),
              password,
            },
        current ? "凭据已更新。" : "TAPD 实例已绑定。",
        true,
      );
    else if (dialog.type === "rule")
      void run(
        {
          type: "tapd.saveRule",
          ruleId: dialog.id,
          instanceId,
          projectId,
          spaceId,
          direction,
          history,
        },
        "同步链路已保存。",
        true,
      );
    else if (dialog.type === "import")
      void run(
        {
          type: "tapd.import",
          instanceId,
          projectId,
          spaceId,
          ...(sync === "none"
            ? {}
            : { sync: sync as "inbound" | "outbound" | "two-way" }),
        },
        "导入已排队。",
        true,
      );
    else if (dialog.type === "remove")
      void run(
        { type: "tapd.removeRule", ruleId: dialog.id },
        "同步链路已移除。",
        true,
      );
    else if (dialog.type === "disconnect")
      void run(
        { type: "tapd.disconnect", instanceId: dialog.id },
        "TAPD 实例已断开。",
        true,
      );
  }
  return (
    <Modal title={title} className="tapd-dialog" onClose={close}>
      <form className="tapd-form" onSubmit={submit}>
        {dialog.type === "bind" && (
          <>
            <label>
              凭据类型
              <Select
                aria-label="凭据类型"
                value={mode}
                disabled={pending || !!current}
                onChange={(event) =>
                  setMode(event.target.value as "account" | "personal-token")
                }
              >
                <option value="account">企业 API 账号</option>
                <option value="personal-token">个人访问令牌</option>
              </Select>
            </label>
            <label>
              实例名称
              <Input
                value={label}
                maxLength={100}
                disabled={pending}
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
            {mode === "account" ? (
              <>
                <label>
                  企业 ID
                  <Input
                    value={companyId}
                    maxLength={100}
                    disabled={pending || !!current}
                    onChange={(event) => setCompanyId(event.target.value)}
                  />
                </label>
                <label>
                  API 账号
                  <Input
                    value={username}
                    autoComplete="off"
                    disabled={pending}
                    onChange={(event) => setUsername(event.target.value)}
                  />
                </label>
                <label>
                  API 密码
                  <Input
                    type="password"
                    value={password}
                    autoComplete="new-password"
                    disabled={pending}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                </label>
                <p>
                  使用 TAPD 企业 API 账号及密码；该账号需有目标项目访问权限。
                </p>
              </>
            ) : (
              <>
                <label>
                  个人访问令牌
                  <Input
                    type="password"
                    value={token}
                    autoComplete="new-password"
                    disabled={pending}
                    onChange={(event) => setToken(event.target.value)}
                  />
                </label>
                <p>令牌需有目标项目访问权限；持续同步仅支持写入 TAPD。</p>
              </>
            )}
          </>
        )}
        {(dialog.type === "rule" || dialog.type === "import") && (
          <>
            <label>
              TAPD 实例
              <Select
                aria-label="TAPD 实例"
                value={instanceId}
                disabled={pending || !!rule}
                onChange={(event) => {
                  const id = event.target.value;
                  setInstance(id);
                  setDirection(
                    view?.instances.find((item) => item.id === id)?.mode ===
                      "personal-token"
                      ? "outbound"
                      : "inbound",
                  );
                  setSync("none");
                  setProject(
                    view?.instances.find((item) => item.id === id)?.projects[0]
                      ?.id ?? "",
                  );
                }}
              >
                {view?.instances.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              TAPD 项目
              <Select
                aria-label="TAPD 项目"
                value={projectId}
                disabled={pending || !!rule}
                onChange={(event) => setProject(event.target.value)}
              >
                {instance?.projects.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </label>
            <label>
              目标空间
              <Select
                aria-label="目标空间"
                value={spaceId}
                disabled={pending || !!rule}
                onChange={(event) => setSpace(event.target.value)}
              >
                {spaces.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </Select>
            </label>
            {dialog.type === "rule" ? (
              <>
                <label>
                  同步方向
                  <Select
                    aria-label="同步方向"
                    value={direction}
                    disabled={pending}
                    onChange={(event) =>
                      setDirection(
                        event.target.value as
                          | "inbound"
                          | "outbound"
                          | "two-way",
                      )
                    }
                  >
                    {instance?.mode !== "personal-token" && (
                      <option value="inbound">仅从 TAPD 同步</option>
                    )}
                    <option value="outbound">仅写入 TAPD</option>
                    {instance?.mode !== "personal-token" && (
                      <option value="two-way">双向同步</option>
                    )}
                  </Select>
                </label>
                <label className="tapd-check">
                  <Checkbox
                    checked={history}
                    disabled={pending}
                    onCheckedChange={(value) => setHistory(value === true)}
                  />
                  导入历史数据
                </label>
              </>
            ) : (
              <label>
                导入后同步
                <Select
                  aria-label="导入后同步"
                  value={sync}
                  disabled={pending}
                  onChange={(event) => setSync(event.target.value)}
                >
                  <option value="none">仅一次性导入</option>
                  {instance?.mode !== "personal-token" && (
                    <option value="inbound">开启从 TAPD 同步</option>
                  )}
                  <option value="outbound">开启写入 TAPD 同步</option>
                  {instance?.mode !== "personal-token" && (
                    <option value="two-way">开启双向同步</option>
                  )}
                </Select>
              </label>
            )}
            <p>
              双向同步会将任务变更和新增需求、缺陷写入
              TAPD。请确认项目访问权限及目标空间。
            </p>
          </>
        )}
        {dialog.type === "webhook" && (
          <>
            <p>
              可在 TAPD 配置此 Webhook
              加快事件同步；未配置时仍按计划轮询。请妥善保管密钥。
            </p>
            <label>
              回调地址
              <Input value={dialog.url} readOnly />
            </label>
            <label>
              密钥
              <Input value={dialog.secret} readOnly />
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void api.copyText(dialog.url)}
            >
              复制地址
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void api.copyText(dialog.secret)}
            >
              复制密钥
            </Button>
          </>
        )}
        {(dialog.type === "remove" || dialog.type === "disconnect") && (
          <p>操作后将停止相关同步，已导入的任务会保留。</p>
        )}
        {error && (
          <p className="team-error" role="alert" data-feedback="error">
            {error}
          </p>
        )}
        <div className="tapd-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={close}
          >
            {dialog.type === "webhook" ? "关闭" : "取消"}
          </Button>
          {dialog.type !== "webhook" && (
            <Button
              type="submit"
              variant={
                dialog.type === "remove" || dialog.type === "disconnect"
                  ? "destructive"
                  : "mono"
              }
              size="sm"
              disabled={
                pending ||
                (dialog.type === "bind" &&
                  (!label.trim() ||
                    (mode === "personal-token"
                      ? !token
                      : !companyId.trim() || !username.trim() || !password))) ||
                ((dialog.type === "rule" || dialog.type === "import") &&
                  (!instanceId || !projectId || !spaceId))
              }
            >
              {pending
                ? "处理中…"
                : dialog.type === "remove" || dialog.type === "disconnect"
                  ? "确认"
                  : "保存"}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  );
}
