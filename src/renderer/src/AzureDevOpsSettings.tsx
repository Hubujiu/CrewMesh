import { FeedbackNotice } from './Feedback'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowLeft, GitFork, Plus, RefreshCw } from './ui-kit/icons';
import type { AzureDevOpsCommand } from "../../shared/azure-devops";
import { formatError } from "./workspace-ui";
import { Modal } from "./Modal";
import { Button } from "./ui-kit/Button";
import { Checkbox } from "./ui-kit/Checkbox";
import { Input } from "./ui-kit/Input";
import { Select } from "./ui-kit/Select";
import { Switch } from "./ui-kit/Switch";
import "./AzureDevOpsSettings.css";

type Dialog =
  | { type: "connect" | "personal" }
  | { type: "repository"; repositoryId: string }
  | { type: "rule"; id?: string }
  | { type: "disconnect" | "unlink" }
  | { type: "remove"; id: string };
type AzureCommand = AzureDevOpsCommand;
const histories = {
  idle: "尚未导入历史数据",
  queued: "正在导入历史数据",
  complete: "已导入历史数据",
  failed: "历史导入失败",
};

export function AzureDevOpsSettings({
  api,
  snapshot,
  back,
}: {
  api: AssistantApi;
  snapshot: Snapshot;
  back: () => void;
}) {
  const view = snapshot.workspace.azureDevOps;
  const organization = snapshot.workspace.organizations.find(
    (item) => item.id === snapshot.workspace.organizationId,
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
      setDialog(undefined);
      setError("");
    }
  };
  async function run(command: AzureCommand, success: string, dismiss = false) {
    if (pending) return;
    setPending(true);
    setError("");
    setMessage("");
    try {
      const result = await api.workspaceCommand(command);
      if (command.type === "azure.startPersonal") {
        if (!result.azureAuthorizationUrl)
          throw new Error("未收到 Microsoft 授权地址。");
        await api.openLink(result.azureAuthorizationUrl);
      }
      if (dismiss) setDialog(undefined);
      setMessage(
        result.azureCleanup
          ? `${success} ${result.azureCleanup} 项 Service Hook 清理已排队，将自动重试。`
          : success,
      );
    } catch (reason) {
      setError(formatError(reason));
    } finally {
      setPending(false);
    }
  }
  const ready = !!view?.organization && !!view.routable;
  const enabled = view?.enabledRepositories ?? [];
  const switchesDisabled = !admin || !enabled.length || !ready || pending;
  return (
    <section className="azure-page" aria-label="Azure Repos">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="azure-back"
        onClick={back}
      >
        <ArrowLeft size={15} />
        外部应用集成
      </Button>
      <div className="azure-content">
        <header className="azure-heading">
          <span className="azure-icon">
            <GitFork size={24} />
          </span>
          <div>
            <h1>Azure Repos</h1>
            <p>
              把 Pull Request 和提交关联到任务，并在 Azure Repos
              上发送任务回链。
            </p>
          </div>
        </header>
        {!dialog && (error || message) && (
          <div className="azure-feedback">
            {error && (
              <p className="team-error" role="alert" data-feedback="error">
                {error}
              </p>
            )}
            {message && <FeedbackNotice message={message} />}
          </div>
        )}
        <section className="azure-section">
          <h2>连接</h2>
          <div className="azure-card">
            <h3 className="azure-card-title">绑定 Azure Repos 应用</h3>
            <div className="azure-row">
              <div>
                {view?.organization ? (
                  <>
                    <strong>{view.organization}</strong>
                    <p>已连接 Azure DevOps 组织。</p>
                  </>
                ) : (
                  <p>
                    {!snapshot.account.server
                      ? "连接团队服务后可绑定 Azure DevOps 组织。"
                      : !view?.configured
                        ? "此团队服务尚未配置 Azure Repos 应用，请管理员先配置 Microsoft Entra 授权凭据和回调地址。"
                        : !view.routable
                          ? "请先为团队服务配置可公开访问的 HTTPS 回调地址。"
                          : !admin
                            ? "请由组织管理员绑定 Azure DevOps 组织。"
                            : "绑定 Azure DevOps 组织后，可启用代码库并同步工作项。"}
                  </p>
                )}
              </div>
              <div className="azure-actions">
                {admin && view?.organization && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={pending}
                    onClick={() => open({ type: "disconnect" })}
                  >
                    断开
                  </Button>
                )}
                {admin && (
                  <Button
                    variant="mono"
                    size="sm"
                    disabled={!view?.configured || !view.routable || pending}
                    onClick={() => open({ type: "connect" })}
                  >
                    {view?.organization ? "重新验证" : "绑定"}
                  </Button>
                )}
              </div>
            </div>
          </div>
          <div className="azure-card azure-row">
            <div>
              <h3>我的 Azure Repos 账户</h3>
              <p>
                {view?.personal
                  ? `${view.personal.name} · ${view.personal.organization}`
                  : view?.personalAuthorization === "pending"
                    ? "等待 Microsoft 授权完成，请在浏览器中继续。"
                    : view?.personalAuthorization === "failed"
                      ? "授权未完成，请重新连接账户。"
                      : "连接 Microsoft 账户，将你的 Pull Request 和提交识别为你本人。"}
              </p>
            </div>
            <div className="azure-actions">
              {view?.personal && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={pending}
                  onClick={() => open({ type: "unlink" })}
                >
                  解除关联
                </Button>
              )}
              <Button
                variant="mono"
                size="sm"
                disabled={
                  !view?.configured ||
                  !view.routable ||
                  !organization ||
                  organization.role === "guest" ||
                  pending
                }
                onClick={() => open({ type: "personal" })}
              >
                {view?.personal ? "重新连接" : "连接账户"}
              </Button>
            </div>
          </div>
        </section>
        <section className="azure-section">
          <h2>启用代码库</h2>
          <div className="azure-card">
            <div className="azure-row">
              <div>
                <h3>代码库</h3>
                <p>
                  启用后为代码库创建 Service Hook，关联 Pull Request
                  和提交到任务。
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                aria-label="刷新代码库"
                title="刷新代码库"
                disabled={!admin || !view?.organization || pending}
                onClick={() =>
                  void run({ type: "azure.refresh" }, "代码库列表已刷新。")
                }
              >
                <RefreshCw size={15} />
              </Button>
            </div>
            {!view?.organization ? (
              <div className="azure-row azure-divider">
                <p>先绑定 Azure DevOps 组织，才能选择要启用的代码库。</p>
              </div>
            ) : !view.repositories.length ? (
              <div className="azure-row azure-divider">
                <p>没有可访问的代码库，请检查组织、项目和仓库权限后刷新。</p>
              </div>
            ) : (
              view.repositories.map((repo) => {
                const binding = enabled.find(
                  (item) => item.repositoryId === repo.id,
                );
                const project = view.projects.find(
                  (item) => item.id === repo.projectId,
                );
                return (
                  <div className="azure-row azure-divider" key={repo.id}>
                    <div>
                      <strong>{repo.name}</strong>
                      <p>
                        {project?.name ?? repo.projectId}
                        {binding
                          ? ` · ${spaces.find((space) => space.id === binding.spaceId)?.name ?? "已绑定空间"}`
                          : ""}
                      </p>
                      {binding?.syncError && (
                        <p className="team-error" role="status" data-feedback="error">
                          {binding.syncError}
                        </p>
                      )}
                    </div>
                    <div className="azure-actions">
                      {binding?.syncError && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={!admin || pending}
                          onClick={() =>
                            void run(
                              { type: "azure.retry", id: binding.id },
                              "同步已加入重试队列。",
                            )
                          }
                        >
                          重试
                        </Button>
                      )}
                      <Switch
                        aria-label={`启用代码库 ${repo.name}`}
                        checked={!!binding}
                        disabled={!admin || !ready || pending || !spaces.length}
                        onCheckedChange={(checked) =>
                          checked
                            ? open({
                                type: "repository",
                                repositoryId: repo.id,
                              })
                            : binding &&
                              void run(
                                {
                                  type: "azure.disableRepository",
                                  id: binding.id,
                                },
                                "代码库已停用。",
                              )
                        }
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
        <section className="azure-section">
          <h2>同步 Azure Boards 工作项</h2>
          <div className="azure-card">
            <div className="azure-row">
              <div>
                <h3>同步链路</h3>
                <p>
                  将 Azure Boards
                  项目和空间绑定后会同步后续变动。可在新建链路时导入历史，也可稍后补导。
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                disabled={
                  !admin ||
                  !ready ||
                  !view?.projects.length ||
                  !spaces.length ||
                  pending
                }
                onClick={() => open({ type: "rule" })}
              >
                <Plus size={14} />
                新建同步
              </Button>
            </div>
            {view?.rules.map((rule) => (
              <div className="azure-row azure-divider azure-rule" key={rule.id}>
                <div>
                  <strong>
                    {view.projects.find(
                      (project) => project.id === rule.projectId,
                    )?.name ?? rule.projectId}
                  </strong>
                  <p>
                    {
                      snapshot.workspace.spaces.find(
                        (space) => space.id === rule.spaceId,
                      )?.name
                    }{" "}
                    · {rule.exportTasks ? "双向同步" : "从 Azure Boards 同步"} ·{" "}
                    {histories[rule.history]}
                  </p>
                  {rule.syncError && (
                    <p className="team-error" data-feedback="error">{rule.syncError}</p>
                  )}
                </div>
                <div className="azure-actions">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!admin || pending}
                    onClick={() => open({ type: "rule", id: rule.id })}
                  >
                    编辑
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!admin || pending || rule.history === "queued"}
                    onClick={() =>
                      void run(
                        { type: "azure.importHistory", id: rule.id },
                        "历史导入已排队。",
                      )
                    }
                  >
                    导入历史
                  </Button>
                  {rule.syncError && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!admin || pending}
                      onClick={() =>
                        void run(
                          { type: "azure.retry", id: rule.id },
                          "同步已加入重试队列。",
                        )
                      }
                    >
                      重试
                    </Button>
                  )}
                  <Button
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
        </section>
        <section className="azure-section">
          <h2>Git PR &amp; Commit 关联到任务</h2>
          {!enabled.length && (
            <div className="azure-notice">
              需先启用代码库。启用后会为其注册 Service
              Hook，下面的开关才会生效。
            </div>
          )}
          <div className="azure-card">
            <div className="azure-card-title">
              <h3>通过关键词匹配关联任务</h3>
              <p>
                在 Pull Request
                标题、描述或来源分支中写上任务编号，或在提交信息中引用任务编号。
              </p>
              <p className="azure-tip">
                例如在标题或提交信息中加入 <code>DEV-123</code>
                ，即可关联该任务。
              </p>
            </div>
            {(
              [
                ["pullRequests", "关联 Pull Request"],
                ["commits", "关联 Git Commit"],
              ] as const
            ).map(([key, label]) => (
              <div className="azure-row azure-divider" key={key}>
                <span>{label}</span>
                <Switch
                  aria-label={label}
                  disabled={switchesDisabled}
                  checked={
                    key === "pullRequests"
                      ? (view?.linkPullRequests ?? true)
                      : (view?.linkCommits ?? false)
                  }
                  onCheckedChange={(checked) =>
                    void run(
                      {
                        type: "azure.linkOptions",
                        pullRequests:
                          key === "pullRequests"
                            ? checked
                            : (view?.linkPullRequests ?? true),
                        commits:
                          key === "commits"
                            ? checked
                            : (view?.linkCommits ?? false),
                      },
                      "关联设置已保存。",
                    )
                  }
                />
              </div>
            ))}
          </div>
          <div className="azure-card">
            <div className="azure-card-title">
              <h3>Pull Request 回链</h3>
              <p>在提到任务的 Pull Request 下评论任务链接。</p>
            </div>
            {(["private", "public"] as const).map((key) => (
              <div className="azure-row azure-divider" key={key}>
                <span>{key === "private" ? "私有项目" : "公开项目"}</span>
                <Switch
                  aria-label={`Pull Request 回链 · ${key === "private" ? "私有项目" : "公开项目"}`}
                  disabled={switchesDisabled}
                  checked={view?.pullRequestBacklinks[key] ?? key === "private"}
                  onCheckedChange={(checked) =>
                    void run(
                      {
                        type: "azure.backlinks",
                        private:
                          key === "private"
                            ? checked
                            : (view?.pullRequestBacklinks.private ?? true),
                        public:
                          key === "public"
                            ? checked
                            : (view?.pullRequestBacklinks.public ?? false),
                      },
                      "回链设置已保存。",
                    )
                  }
                />
              </div>
            ))}
          </div>
        </section>
      </div>
      {dialog && (
        <AzureDialog
          key={JSON.stringify(dialog)}
          dialog={dialog}
          view={view}
          spaces={spaces}
          pending={pending}
          error={error}
          close={close}
          run={run}
        />
      )}
    </section>
  );
}

function AzureDialog({
  dialog,
  view,
  spaces,
  pending,
  error,
  close,
  run,
}: {
  dialog: Dialog;
  view: Snapshot["workspace"]["azureDevOps"];
  spaces: Snapshot["workspace"]["spaces"];
  pending: boolean;
  error: string;
  close: () => void;
  run: (
    command: AzureCommand,
    success: string,
    dismiss?: boolean,
  ) => Promise<void>;
}) {
  const rule =
    dialog.type === "rule"
      ? view?.rules.find((item) => item.id === dialog.id)
      : undefined;
  const [organization, setOrganization] = useState(view?.organization ?? "");
  const [spaceId, setSpaceId] = useState(rule?.spaceId ?? spaces[0]?.id ?? "");
  const [projectId, setProjectId] = useState(
    rule?.projectId ?? view?.projects[0]?.id ?? "",
  );
  const [history, setHistory] = useState(false);
  const [exportTasks, setExportTasks] = useState(rule?.exportTasks ?? false);
  const privateProject =
    view?.projects.find((project) => project.id === projectId)?.visibility ===
    "private";
  const title =
    dialog.type === "connect"
      ? view?.organization
        ? "重新验证 Azure DevOps 组织"
        : "绑定 Azure DevOps 组织"
      : dialog.type === "personal"
        ? "连接 Microsoft 账户"
        : dialog.type === "repository"
          ? "启用代码库"
          : dialog.type === "rule"
            ? rule
              ? "编辑同步链路"
              : "新建同步链路"
            : dialog.type === "disconnect"
              ? "断开 Azure DevOps"
              : dialog.type === "unlink"
                ? "解除个人账户关联"
                : "移除同步链路";
  const confirm =
    dialog.type === "disconnect" ||
    dialog.type === "unlink" ||
    dialog.type === "remove";
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (dialog.type === "connect") {
      void run(
        { type: "azure.connect", organization: organization.trim() },
        view?.organization
          ? "Azure DevOps 组织已重新验证。"
          : "Azure DevOps 组织已绑定。",
        true,
      );
    } else if (dialog.type === "personal") {
      void run(
        { type: "azure.startPersonal", organization: organization.trim() },
        "已打开 Microsoft 授权页面，完成授权后返回。",
        true,
      );
    } else if (dialog.type === "repository") {
      void run(
        {
          type: "azure.enableRepository",
          repositoryId: dialog.repositoryId,
          spaceId,
        },
        "代码库已启用。",
        true,
      );
    } else if (dialog.type === "rule") {
      void run(
        {
          type: "azure.saveRule",
          id: dialog.id,
          projectId,
          spaceId,
          importHistory: history,
          exportTasks: privateProject && exportTasks,
        },
        "同步链路已保存。",
        true,
      );
    } else if (dialog.type === "disconnect") {
      void run({ type: "azure.disconnect" }, "Azure DevOps 已断开。", true);
    } else if (dialog.type === "unlink") {
      void run({ type: "azure.unlinkPersonal" }, "个人账户已解除关联。", true);
    } else if (dialog.type === "remove") {
      void run(
        { type: "azure.removeRule", id: dialog.id },
        "同步链路已移除。",
        true,
      );
    }
  }
  return (
    <Modal title={title} className="azure-dialog" onClose={close}>
      <form className="azure-form" onSubmit={submit}>
        {(dialog.type === "connect" || dialog.type === "personal") && (
          <>
            <label>
              Azure DevOps 组织名
              <Input
                data-initial-focus
                value={organization}
                maxLength={100}
                onChange={(event) => setOrganization(event.target.value)}
                placeholder="例如 my-organization"
                disabled={
                  pending || (dialog.type === "connect" && !!view?.organization)
                }
              />
            </label>
            <p>
              {dialog.type === "personal"
                ? "将打开 Microsoft 登录页面。你的账户需要有该组织及项目的访问权限。"
                : "组织连接需要访问项目、代码库并管理 Service Hook 的权限。请确认团队服务已配置 Microsoft Entra 应用和 HTTPS 回调。"}
            </p>
          </>
        )}
        {dialog.type === "rule" && (
          <label>
            Azure Boards 项目
            <Select
              aria-label="Azure Boards 项目"
              value={projectId}
              disabled={pending || !!rule}
              onChange={(event) => {
                setProjectId(event.target.value);
                setExportTasks(false);
              }}
            >
              {view?.projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        {(dialog.type === "repository" || dialog.type === "rule") && (
          <label>
            目标空间
            <Select
              aria-label="目标空间"
              value={spaceId}
              disabled={pending || !!rule}
              onChange={(event) => setSpaceId(event.target.value)}
            >
              {spaces.map((space) => (
                <option key={space.id} value={space.id}>
                  {space.name}
                </option>
              ))}
            </Select>
          </label>
        )}
        {dialog.type === "rule" && (
          <>
            <label className="azure-check">
              <Checkbox
                checked={history}
                disabled={pending || rule?.history === "queued"}
                onCheckedChange={(value) => setHistory(value === true)}
              />
              导入历史数据
            </label>
            <label className="azure-check">
              <Checkbox
                checked={privateProject && exportTasks}
                disabled={pending || !privateProject}
                onCheckedChange={(value) => setExportTasks(value === true)}
              />
              将任务变更同步到 Azure Boards
            </label>
            <p>任务写回适用于私有项目。</p>
          </>
        )}
        {confirm && (
          <p>
            {dialog.type === "disconnect"
              ? "断开会停止同步并清理关联的 Service Hook。已创建的任务会保留。"
              : dialog.type === "unlink"
                ? "解除后不再使用你的 Microsoft 身份关联新活动。"
                : "移除后将停止该链路的同步，已创建的任务会保留。"}
          </p>
        )}
        {error && (
          <p className="team-error" role="alert" data-feedback="error">
            {error}
          </p>
        )}
        <div className="azure-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={close}
          >
            取消
          </Button>
          <Button
            type="submit"
            variant={confirm ? "destructive" : "mono"}
            size="sm"
            disabled={
              pending ||
              ((dialog.type === "connect" || dialog.type === "personal") &&
                !organization.trim()) ||
              ((dialog.type === "repository" || dialog.type === "rule") &&
                !spaceId) ||
              (dialog.type === "rule" && !projectId)
            }
          >
            {pending
              ? "处理中…"
              : confirm
                ? "确认"
                : dialog.type === "personal"
                  ? "连接账户"
                  : "保存"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
