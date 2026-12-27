window.__ModuleLoader__.load({
  id: 'dsh-archive-cleanup',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useState, useEffect, useCallback, useMemo } = React;
    const API = '/api/archive-cleanup';

    async function api(path, body = {}) {
      const response = await fetch(`${API}/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const text = await response.text();
      let data;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        const error = new Error(text || `HTTP ${response.status}`);
        error.status = response.status;
        throw error;
      }
      if (!data || data.ok === false) {
        const error = new Error(data?.error?.message || `HTTP ${response.status}`);
        error.code = data?.error?.code;
        error.details = data?.error?.details;
        error.status = response.status;
        throw error;
      }
      return data;
    }

    let navigateToArchive = () => {};
    const modalListeners = new Set();
    let modalValue = null;
    function setModal(next) {
      modalValue = next;
      for (const listener of modalListeners) listener(next);
    }
    function useModal() {
      const [value, setValue] = useState(modalValue);
      useEffect(() => {
        modalListeners.add(setValue);
        setValue(modalValue);
        return () => modalListeners.delete(setValue);
      }, []);
      return [value, () => setModal(null)];
    }

    function useArchiveState(pollMs = 5000) {
      const [data, setData] = useState(null);
      const [error, setError] = useState('');
      const load = useCallback(async () => {
        try {
          const next = await api('state');
          setData(next);
          setError('');
        } catch (err) {
          setError(err.message || String(err));
        }
      }, []);
      useEffect(() => {
        let alive = true;
        const run = async () => {
          if (alive) await load();
        };
        void run();
        const timer = setInterval(() => { if (alive) void load(); }, pollMs);
        return () => {
          alive = false;
          clearInterval(timer);
        };
      }, [load, pollMs]);
      return { data, error, reload: load };
    }

    const CSS = `
.dsh-ac-root{height:100%;overflow:auto;box-sizing:border-box;padding:26px 28px 64px;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-base);}
.dsh-ac-inner{max-width:1040px;margin:0 auto;}
.dsh-ac-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-bottom:18px;}
.dsh-ac-title{margin:0;font-size:22px;font-weight:650;letter-spacing:.01em;}
.dsh-ac-sub{margin:6px 0 0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.6;}
.dsh-ac-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;}
.dsh-ac-tabs{display:flex;gap:6px;margin:14px 0 16px;border-bottom:1px solid var(--dsw-alias-border-l1);}
.dsh-ac-tab{appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:13px;padding:9px 12px;border-radius:8px 8px 0 0;cursor:pointer;}
.dsh-ac-tab:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}
.dsh-ac-tab-on{color:var(--dsw-alias-label-primary);font-weight:600;box-shadow:inset 0 -2px 0 var(--dsw-alias-brand-primary);}
.dsh-ac-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.2;padding:7px 10px;border-radius:7px;cursor:pointer;}
.dsh-ac-btn:hover{background:var(--dsw-alias-bg-overlay);}
.dsh-ac-btn:disabled{opacity:.45;cursor:not-allowed;}
.dsh-ac-btn-danger{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);}
.dsh-ac-btn-ghost{background:transparent;}
.dsh-ac-link{appearance:none;border:0;background:transparent;padding:0;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer;text-decoration:underline;text-underline-offset:2px;}
.dsh-ac-link:hover{color:var(--dsw-alias-label-primary);}
.dsh-ac-group{margin-bottom:12px;overflow:hidden;}
.dsh-ac-group-head{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;font-weight:600;padding:11px 14px;cursor:pointer;text-align:left;}
.dsh-ac-group-head:hover{background:var(--dsw-alias-bg-layer-2);}
.dsh-ac-muted{color:var(--dsw-alias-label-secondary);font-weight:400;}
.dsh-ac-bulkbar{display:flex;align-items:center;gap:10px;margin:0 0 12px;padding:8px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);font-size:12px;line-height:1.5;}
.dsh-ac-bulk-all{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;font-weight:600;white-space:nowrap;cursor:pointer;}
.dsh-ac-bulk-all input{margin:0;}
.dsh-ac-bulk-count{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsh-ac-row{display:flex;align-items:flex-start;gap:10px;padding:13px 14px;border-top:1px solid var(--dsw-alias-border-l1);}
.dsh-ac-row-check{flex:0 0 auto;display:inline-flex;align-items:center;padding-top:4px;cursor:pointer;}
.dsh-ac-row-check input{margin:0;}
.dsh-ac-row-main{flex:1 1 auto;min-width:0;}
.dsh-ac-row-title{font-size:14px;font-weight:600;line-height:1.5;overflow-wrap:anywhere;}
.dsh-ac-row-meta{display:flex;flex-wrap:wrap;gap:6px 12px;margin-top:6px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5;}
.dsh-ac-row-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;}
.dsh-ac-pill{display:inline-flex;align-items:center;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:2px 8px;font-size:11px;line-height:1.5;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);}
.dsh-ac-pill-ok{color:var(--dsw-alias-state-success-primary);border-color:var(--dsw-alias-state-success-primary);}
.dsh-ac-pill-warn{color:var(--dsw-alias-state-warn-primary);border-color:var(--dsw-alias-state-warn-primary);}
.dsh-ac-pill-err{color:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);}
.dsh-ac-empty{padding:34px 18px;text-align:center;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.7;}
.dsh-ac-warn{margin:10px 0;padding:9px 11px;border:1px solid var(--dsw-alias-state-warn-primary);border-radius:8px;color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.6;}
.dsh-ac-err{margin:10px 0;padding:9px 11px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:8px;color:var(--dsw-alias-state-error-primary);font-size:12px;line-height:1.6;white-space:pre-wrap;}
.dsh-ac-list{padding:0 14px 8px;}
.dsh-ac-file{display:flex;align-items:flex-start;gap:9px;padding:8px 0;border-top:1px solid var(--dsw-alias-border-l1);font-size:12px;}
.dsh-ac-file:first-child{border-top:0;}
.dsh-ac-file input{margin-top:2px;}
.dsh-ac-file-body{min-width:0;flex:1;}
.dsh-ac-file-path{overflow-wrap:anywhere;line-height:1.5;}
.dsh-ac-file-meta{display:flex;flex-wrap:wrap;gap:5px 8px;align-items:center;color:var(--dsw-alias-label-secondary);margin-top:3px;font-size:11px;}
.dsh-ac-toolbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px;}
.dsh-ac-select,.dsh-ac-input{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:7px;padding:7px 9px;font:inherit;font-size:12px;}
.dsh-ac-input{flex:1;min-width:180px;}
.dsh-ac-notices{margin-top:14px;padding:11px 14px;font-size:12px;line-height:1.7;color:var(--dsw-alias-label-secondary);}
.dsh-ac-notice{padding:3px 0;}
.dsh-ac-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(0,0,0,.46);pointer-events:auto;}
.dsh-ac-modal{display:flex;flex-direction:column;width:min(720px,100%);max-height:86vh;overflow:hidden;box-sizing:border-box;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:14px;color:var(--dsw-alias-label-primary);box-shadow:0 18px 60px rgba(0,0,0,.28);}
.dsh-ac-modal-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 20px 6px;flex:0 0 auto;}
.dsh-ac-modal-head h2{margin:0;font-size:18px;font-weight:650;line-height:1.45;}
.dsh-ac-modal-body{flex:1 1 auto;min-height:0;overflow:auto;padding:2px 20px 14px;}
.dsh-ac-modal-foot{flex:0 0 auto;padding:12px 20px 16px;border-top:1px solid var(--dsw-alias-border-l1);}
.dsh-ac-modal-foot .dsh-ac-actions{margin-top:0;}
.dsh-ac-close{appearance:none;flex:0 0 auto;width:30px;height:30px;margin:-3px -6px 0 0;display:inline-flex;align-items:center;justify-content:center;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:20px;line-height:1;cursor:pointer;}
.dsh-ac-close:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);}
.dsh-ac-close:disabled{opacity:.4;cursor:not-allowed;}
.dsh-ac-close:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px;}
.dsh-ac-modal p{margin:6px 0;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.65;}
.dsh-ac-fieldset{border:1px solid var(--dsw-alias-border-l1);border-radius:9px;padding:10px 12px;margin:12px 0;}
.dsh-ac-fieldset legend{padding:0 5px;font-size:12px;color:var(--dsw-alias-label-secondary);}
.dsh-ac-check{display:flex;align-items:flex-start;gap:8px;font-size:12px;line-height:1.6;padding:5px 0;}
.dsh-ac-check input{margin-top:3px;}
.dsh-ac-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;margin-top:16px;}
.dsh-ac-wf{border:1px solid var(--dsw-alias-border-l1);border-radius:9px;margin:12px 0;overflow:hidden;}
.dsh-ac-wf-head{display:flex;align-items:center;gap:6px;padding:6px 8px;background:var(--dsw-alias-bg-layer-2);}
.dsh-ac-wf-all{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;padding:4px 6px;border-radius:6px;font-size:12px;font-weight:600;line-height:1.4;white-space:nowrap;cursor:pointer;}
.dsh-ac-wf-all input{margin:0;}
.dsh-ac-wf-all-off{color:var(--dsw-alias-label-secondary);font-weight:400;cursor:default;}
.dsh-ac-wf-toggle{appearance:none;flex:1 1 auto;min-width:0;display:flex;align-items:center;gap:7px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:1.4;padding:4px 6px;text-align:left;cursor:pointer;}
.dsh-ac-wf-toggle:hover{background:var(--dsw-alias-bg-overlay);}
.dsh-ac-wf-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-1px;}
.dsh-ac-wf-chevron{display:inline-block;width:10px;flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-size:11px;}
.dsh-ac-wf-title{font-weight:600;white-space:nowrap;}
.dsh-ac-wf-summary{flex:1 1 auto;min-width:0;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.dsh-ac-wf-hint{flex:0 0 auto;color:var(--dsw-alias-label-secondary);font-size:11px;}
.dsh-ac-wf-body{padding:0 12px;border-top:1px solid var(--dsw-alias-border-l1);}
.dsh-ac-wf-body .dsh-ac-list{padding:0;}
.dsh-ac-wf-empty{padding:16px 12px;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.6;text-align:center;}
.dsh-ac-batch-group{padding-top:4px;}
.dsh-ac-batch-group + .dsh-ac-batch-group{margin-top:4px;border-top:1px solid var(--dsw-alias-border-l1);}
.dsh-ac-batch-session{padding:6px 0 2px;font-size:12px;font-weight:600;line-height:1.5;overflow-wrap:anywhere;}
.dsh-ac-batch-session .dsh-ac-muted{font-weight:400;font-size:11px;}
.dsh-ac-menu-row{display:flex;align-items:center;width:100%;appearance:none;border:0;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;padding:8px 12px;text-align:left;cursor:pointer;border-radius:6px;}
.dsh-ac-menu-row:hover{background:var(--dsw-alias-bg-layer-2);}
.dsh-ac-count{font-size:11px;line-height:1.2;padding:1px 5px;border-radius:999px;border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary);}
.dsh-ac-files-view{padding:14px;}
.dsh-ac-toolbar-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:10px;}
.dsh-ac-copy{font-size:11px;color:var(--dsw-alias-label-secondary);}
`;

    function Styles() {
      return h('style', null, CSS);
    }

    function Icon({ size = 18 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: 'M4 8.2h16v10.3a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5V8.2Z' }),
      h('path', { d: 'M3.2 5.2h17.6a.8.8 0 0 1 .8.8v2.2H2.4V6a.8.8 0 0 1 .8-.8Z' }),
      h('path', { d: 'M9.2 12.2h5.6' }),
      h('path', { d: 'M12 15.4v3.2m0 0-1.5-1.5M12 18.6l1.5-1.5' }));
    }

    function PanelIcon({ size = 18 }) {
      return h('span', { style: { display: 'inline-flex', color: 'currentColor' } }, h(Icon, { size: typeof size === 'number' ? size : 18 }));
    }

    function Trailing() {
      const { data } = useArchiveState(5000);
      const count = data?.sessions?.length ?? 0;
      if (!count) return null;
      return h('span', { className: 'dsh-ac-count', title: `${count} 个已归档会话` }, String(count));
    }

    function formatDate(value) {
      if (!value) return '—';
      try {
        return new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
      } catch {
        return '—';
      }
    }

    function formatBytes(bytes) {
      const n = Number(bytes);
      if (!Number.isFinite(n) || n < 0) return '—';
      if (n < 1024) return `${Math.round(n)} B`;
      if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
      if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
      return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
    }

    function policySummary(policy) {
      if (!policy) return '未设置';
      if (policy.legacy) return '未设置到期范围';
      const parts = [];
      if (policy.conversation) parts.push('对话');
      if (policy.filesCreated) parts.push('新建文件');
      if (policy.filesModified) parts.push('改动文件');
      if (policy.filesUnknown) parts.push('不确定文件');
      return parts.length ? parts.join(' + ') : '不自动清理';
    }

    function remainingText(policy) {
      if (!policy || policy.legacy || !policy.expiresAt) return '未设置到期时间';
      const diff = policy.expiresAt - Date.now();
      if (diff <= 0) return '已到期，等待检查';
      const days = Math.ceil(diff / 86400000);
      const hours = Math.ceil(diff / 3600000);
      return days >= 1 ? `剩余 ${days} 天` : `剩余 ${hours} 小时`;
    }

    function categoryLabel(file) {
      if (file.shared) return '共用';
      if (file.outsideRoot) return '工作区外';
      if (!file.exists) return '已不存在';
      if (file.created === true) return '本会话新建';
      if (file.modified === true) return '本会话改动';
      return '来源不确定';
    }

    function CheckField({ checked, onChange, disabled, children }) {
      return h('label', { className: 'dsh-ac-check' },
        h('input', { type: 'checkbox', checked, disabled, onChange: (event) => onChange(event.target.checked) }),
        h('span', null, children));
    }

    function PolicyFields({ policy, setPolicy, retentionDisabled }) {
      const set = (patch) => setPolicy((current) => ({ ...current, ...patch }));
      return h(React.Fragment, null,
        h('div', { className: 'dsh-ac-toolbar-row' },
          h('span', { className: 'dsh-ac-muted', style: { fontSize: 12 } }, '到期时间'),
          h('select', {
            className: 'dsh-ac-select',
            value: policy.retentionDays,
            disabled: retentionDisabled,
            onChange: (event) => set({ retentionDays: Number(event.target.value) }),
          },
          h('option', { value: 30 }, '30 天后'),
          h('option', { value: 7 }, '7 天后'))),
        h('fieldset', { className: 'dsh-ac-fieldset' },
          h('legend', null, '到期清理范围'),
          h(CheckField, {
            checked: policy.conversation,
            onChange: (value) => set({ conversation: value }),
          }, '对话记录与附属缓存（会话记录、子代理、侧会话、任务树、投影缓存、仅被该会话引用的附件）'),
          h(CheckField, {
            checked: policy.filesCreated,
            onChange: (value) => set({ filesCreated: value }),
          }, '本会话新建且未共用的工作文件'),
          h(CheckField, {
            checked: policy.filesModified,
            onChange: (value) => set({ filesModified: value }),
          }, '本会话改动过的原有文件（默认不勾，可能影响你原来的文档）'),
          h(CheckField, {
            checked: policy.filesUnknown,
            onChange: (value) => set({ filesUnknown: value }),
          }, '来源不确定的工作文件（默认不勾，建议先在工作区文件里确认）')),
        h('p', null, '未勾选的项到期保留。普通分叉会话、Git 分支和提交默认保留；已发出或云端副本无法由本机撤回。'));
    }

    function ModalShell({ title, ariaLabel, onClose, busy, footer, children }) {
      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault();
          if (!busy) onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
      }, [busy, onClose]);
      return h('div', {
        className: 'dsh-ac-overlay',
        role: 'dialog',
        'aria-modal': true,
        'aria-label': ariaLabel || title,
        onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) onClose(); },
      },
      h(Styles),
      h('div', { className: 'dsh-ac-modal' },
        h('div', { className: 'dsh-ac-modal-head' },
          h('h2', null, title),
          h('button', {
            className: 'dsh-ac-close', type: 'button', 'aria-label': '关闭', title: '关闭（Esc）',
            disabled: busy, onClick: () => onClose(),
          }, '×')),
        h('div', { className: 'dsh-ac-modal-body' }, children),
        footer ? h('div', { className: 'dsh-ac-modal-foot' }, footer) : null));
    }

    function ArchiveDialog({ modal, onClose }) {
      const [policy, setPolicy] = useState({ retentionDays: 30, conversation: true, filesCreated: true, filesModified: false, filesUnknown: false, forks: false });
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const submit = async () => {
        setBusy(true);
        setError('');
        try {
          await api('archive', { sessionId: modal.sessionId, policy });
          navigateToArchive();
          onClose();
        } catch (err) {
          setError(err.message || String(err));
        } finally {
          setBusy(false);
        }
      };
      const footer = h('div', { className: 'dsh-ac-actions' },
        h('button', { className: 'dsh-ac-btn', type: 'button', onClick: onClose, disabled: busy }, '取消'),
        h('button', { className: 'dsh-ac-btn', type: 'button', onClick: submit, disabled: busy }, busy ? '正在归档…' : '归档'));
      return h(ModalShell, { title: '归档并设置清理', onClose, busy, footer },
        h('p', null, `会话「${modal.title || '未命名会话'}」`),
        h(PolicyFields, { policy, setPolicy }),
        error ? h('div', { className: 'dsh-ac-err' }, error) : null);
    }

    function PolicyDialog({ modal, onClose, onDone }) {
      const session = modal.session || {};
      const initialPolicy = { retentionDays: 30, conversation: true, filesCreated: true, filesModified: false, filesUnknown: false, forks: false, ...(modal.policy || session.policy || {}) };
      const [policy, setPolicy] = useState(() => ({ ...initialPolicy }));
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const originalRetention = initialPolicy.retentionDays;
      const submit = async () => {
        setBusy(true);
        setError('');
        try {
          await api('policy', {
            sessionId: modal.sessionId || session.sessionId,
            policy,
            resetTimer: policy.retentionDays !== originalRetention,
          });
          await onDone();
          onClose();
        } catch (err) {
          setError(err.message || String(err));
        } finally {
          setBusy(false);
        }
      };
      const footer = h('div', { className: 'dsh-ac-actions' },
        h('button', { className: 'dsh-ac-btn', type: 'button', onClick: onClose, disabled: busy }, '取消'),
        h('button', { className: 'dsh-ac-btn', type: 'button', onClick: submit, disabled: busy }, busy ? '正在保存…' : '保存'));
      return h(ModalShell, { title: '到期清理范围', onClose, busy, footer },
        h('p', null, `会话「${modal.title || session.title || '未命名会话'}」`),
        h(PolicyFields, { policy, setPolicy }),
        h('p', null, '切换 7 天 / 30 天会从现在重新计时；只改清理范围不会重置时间。'),
        error ? h('div', { className: 'dsh-ac-err' }, error) : null);
    }

    function DeleteDialog({ modal, onClose, onDone }) {
      const plan = modal.plan;
      const [selected, setSelected] = useState(() => new Set(plan.defaultSelected || []));
      const [deleteConversation, setDeleteConversation] = useState(plan.policy.conversation !== false);
      const [filesOpen, setFilesOpen] = useState(false);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const toggle = (filePath) => {
        setSelected((current) => {
          const next = new Set(current);
          if (next.has(filePath)) next.delete(filePath);
          else next.add(filePath);
          return next;
        });
      };
      const selectableFiles = useMemo(
        () => plan.files.filter((file) => file.safe === true && file.exists !== false && file.shared !== true && file.outsideRoot !== true),
        [plan.files],
      );
      const selectedFiles = useMemo(() => plan.files.filter((file) => selected.has(file.path)), [plan.files, selected]);
      const allSelected = selectableFiles.length > 0 && selectableFiles.every((file) => selected.has(file.path));
      const someSelected = selectableFiles.some((file) => selected.has(file.path));
      const toggleAll = () => {
        setSelected((current) => {
          const next = new Set(current);
          if (allSelected) {
            for (const file of selectableFiles) next.delete(file.path);
          } else {
            for (const file of selectableFiles) next.add(file.path);
          }
          return next;
        });
      };
      const count = selectedFiles.length;
      const doDelete = async () => {
        if (busy) return;
        if (!deleteConversation && count === 0) {
          setError('没有勾选任何要清理的内容。');
          return;
        }
        setBusy(true);
        setError('');
        try {
          const files = selectedFiles.map((file) => ({ path: file.path, mtimeMs: file.mtimeMs, size: file.size }));
          await api('delete', { sessionId: plan.sessionId, deleteConversation, files });
          await onDone();
          onClose();
        } catch (err) {
          setError(err.message || String(err));
        } finally {
          setBusy(false);
        }
      };
      const footer = h('div', { className: 'dsh-ac-actions' },
        h('button', { className: 'dsh-ac-btn', type: 'button', onClick: onClose, disabled: busy }, '取消'),
        h('button', { className: 'dsh-ac-btn dsh-ac-btn-danger', type: 'button', onClick: () => void doDelete(), disabled: busy || (!deleteConversation && count === 0) }, busy ? '正在处理…' : '删除'));
      return h(ModalShell, { title: '删除归档会话', onClose, busy, footer },
        h('p', null, `会话「${plan.title}」 · 工作区「${plan.workspaceTitle}」`),
        h('p', null, '对话记录和附属缓存会按 DSH 的永久删除流程处理，不能从系统回收站恢复。勾选的工作文件先移到系统回收站，之后由你统一清空。'),
        h('fieldset', { className: 'dsh-ac-fieldset' },
          h('legend', null, '对话记录'),
          h(CheckField, {
            checked: deleteConversation,
            onChange: setDeleteConversation,
          }, '同时删除对话记录、子代理和侧会话（普通分叉会话保留）')),
        plan.warnings.map((warning, index) => h('div', { className: 'dsh-ac-warn', key: index }, warning)),
        h('div', { className: 'dsh-ac-wf' },
          h('div', { className: 'dsh-ac-wf-head' },
            h('label', {
              className: `dsh-ac-wf-all${selectableFiles.length === 0 ? ' dsh-ac-wf-all-off' : ''}`,
              title: selectableFiles.length === 0 ? '没有可清理的工作文件' : '全选可清理的工作文件',
            },
              h('input', {
                type: 'checkbox',
                checked: allSelected,
                disabled: busy || selectableFiles.length === 0,
                ref: (node) => { if (node) node.indeterminate = someSelected && !allSelected; },
                'aria-label': '全选可清理的工作文件',
                onChange: toggleAll,
              }),
              h('span', null, '全选')),
            plan.files.length === 0 ? null : h('button', {
              className: 'dsh-ac-wf-toggle', type: 'button', 'aria-expanded': filesOpen, 'aria-controls': 'dsh-ac-workfiles',
              onClick: () => setFilesOpen((open) => !open),
            },
              h('span', { className: 'dsh-ac-wf-chevron', 'aria-hidden': true }, filesOpen ? '▾' : '▸'),
              h('span', { className: 'dsh-ac-wf-title' }, '工作文件'),
              h('span', { className: 'dsh-ac-wf-summary' }, `共 ${plan.files.length} 个 · 已选 ${count} 个`),
              h('span', { className: 'dsh-ac-wf-hint' }, filesOpen ? '收起' : '展开'))),
          plan.files.length === 0
            ? h('div', { className: 'dsh-ac-wf-empty' }, '没有从会话记录或变更记录中识别到工作文件。')
            : filesOpen ? h('div', { className: 'dsh-ac-wf-body', id: 'dsh-ac-workfiles' },
              h('div', { className: 'dsh-ac-list' }, plan.files.map((file) => {
                const disabled = !file.safe || file.shared || file.outsideRoot || !file.exists;
                return h('label', { className: 'dsh-ac-file', key: file.path },
                  h('input', {
                    type: 'checkbox',
                    checked: selected.has(file.path),
                    disabled,
                    onChange: () => toggle(file.path),
                  }),
                  h('span', { className: 'dsh-ac-file-body' },
                    h('div', { className: 'dsh-ac-file-path' }, file.relative || file.path),
                    h('div', { className: 'dsh-ac-file-meta' },
                      h('span', null, categoryLabel(file)),
                      disabled ? h('span', { className: 'dsh-ac-pill dsh-ac-pill-warn' }, '不可清理') : null,
                      file.exists ? h('span', null, formatBytes(file.size)) : null,
                      h('span', null, file.evidence === 'workspace-changes' ? '变更记录' : '会话日志'))));
              }))) : null),
        h('p', null, '只处理清单里勾选的单个文件，不删整个文件夹或工作区根目录。共用、已不存在或工作区外的文件不可选；来源不确定的文件默认不勾选，可用“全选”一并选中。已经发出、同步或备份到别处的副本不会被撤回。'),
        error ? h('div', { className: 'dsh-ac-err' }, error) : null);
    }

    function BatchDeleteDialog({ modal, onClose, onDone }) {
      const plans = modal.plans;
      const allFiles = useMemo(() => plans.flatMap((plan) => plan.files.map((file) => ({
        ...file,
        key: `${plan.sessionId}\u0000${file.path}`,
        sessionId: plan.sessionId,
      }))), [plans]);
      const [selected, setSelected] = useState(() => {
        const initial = new Set();
        for (const plan of plans) {
          for (const filePath of plan.defaultSelected || []) initial.add(`${plan.sessionId}\u0000${filePath}`);
        }
        return initial;
      });
      const [deleteConversation, setDeleteConversation] = useState(true);
      const [filesOpen, setFilesOpen] = useState(false);
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const selectableFiles = useMemo(
        () => allFiles.filter((file) => file.safe === true && file.exists !== false && file.shared !== true && file.outsideRoot !== true),
        [allFiles],
      );
      const selectedFiles = useMemo(() => allFiles.filter((file) => selected.has(file.key)), [allFiles, selected]);
      const allSelected = selectableFiles.length > 0 && selectableFiles.every((file) => selected.has(file.key));
      const someSelected = selectableFiles.some((file) => selected.has(file.key));
      const toggle = (key) => {
        setSelected((current) => {
          const next = new Set(current);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        });
      };
      const toggleAll = () => {
        setSelected((current) => {
          const next = new Set(current);
          if (allSelected) {
            for (const file of selectableFiles) next.delete(file.key);
          } else {
            for (const file of selectableFiles) next.add(file.key);
          }
          return next;
        });
      };
      const count = selectedFiles.length;
      const hasUnknown = allFiles.some((file) => file.exists && file.category === 'unknown');
      const hasShared = allFiles.some((file) => file.exists && file.shared);
      const noFileCount = plans.filter((plan) => !allFiles.some((file) => file.sessionId === plan.sessionId)).length;
      const doDelete = async () => {
        if (busy) return;
        const items = plans
          .map((plan) => ({
            sessionId: plan.sessionId,
            files: selectedFiles
              .filter((file) => file.sessionId === plan.sessionId)
              .map((file) => ({ path: file.path, mtimeMs: file.mtimeMs, size: file.size })),
          }))
          .filter((item) => deleteConversation || item.files.length > 0);
        if (items.length === 0) {
          setError('没有勾选任何要清理的内容。');
          return;
        }
        setBusy(true);
        setError('');
        try {
          const result = await api('batch-delete', { deleteConversation, items });
          await onDone(result);
          onClose();
        } catch (err) {
          setError(err.status === 404 || err.status === 405
            ? '批量删除接口还没加载，请到 Plugins 把“归档与清理”停用再启用，或重启 DSH 后再试。'
            : (err.message || String(err)));
        } finally {
          setBusy(false);
        }
      };
      const footer = h('div', { className: 'dsh-ac-actions' },
        h('button', { className: 'dsh-ac-btn', type: 'button', onClick: onClose, disabled: busy }, '取消'),
        h('button', { className: 'dsh-ac-btn dsh-ac-btn-danger', type: 'button', onClick: () => void doDelete(), disabled: busy || (!deleteConversation && count === 0) }, busy ? '正在处理…' : '删除'));
      return h(ModalShell, { title: '批量删除归档会话', onClose, busy, footer },
        h('p', null, `已选择 ${plans.length} 个归档会话。对话记录和附属缓存会按 DSH 的永久删除流程处理，不能从系统回收站恢复。勾选的工作文件先移到系统回收站，之后由你统一清空。`),
        h('fieldset', { className: 'dsh-ac-fieldset' },
          h('legend', null, '对话记录'),
          h(CheckField, {
            checked: deleteConversation,
            onChange: setDeleteConversation,
          }, '同时删除所选会话的对话记录、子代理和侧会话（普通分叉会话保留）')),
        hasUnknown ? h('div', { className: 'dsh-ac-warn' }, '部分文件来源不确定，默认不会自动清理，需要手动勾选。') : null,
        hasShared ? h('div', { className: 'dsh-ac-warn' }, '有文件被其他会话引用，已标记为共用，不会自动清理。') : null,
        noFileCount > 0 ? h('p', null, deleteConversation
          ? `其中 ${noFileCount} 个会话没有工作文件记录，将只删除对话记录。`
          : `其中 ${noFileCount} 个会话没有工作文件记录，不会被处理。`) : null,
        h('div', { className: 'dsh-ac-wf' },
          h('div', { className: 'dsh-ac-wf-head' },
            h('label', {
              className: `dsh-ac-wf-all${selectableFiles.length === 0 ? ' dsh-ac-wf-all-off' : ''}`,
              title: selectableFiles.length === 0 ? '没有可清理的工作文件' : '全选可清理的工作文件',
            },
              h('input', {
                type: 'checkbox',
                checked: allSelected,
                disabled: busy || selectableFiles.length === 0,
                ref: (node) => { if (node) node.indeterminate = someSelected && !allSelected; },
                'aria-label': '全选可清理的工作文件',
                onChange: toggleAll,
              }),
              h('span', null, '全选')),
            allFiles.length === 0 ? null : h('button', {
              className: 'dsh-ac-wf-toggle', type: 'button', 'aria-expanded': filesOpen, 'aria-controls': 'dsh-ac-batch-workfiles',
              onClick: () => setFilesOpen((open) => !open),
            },
              h('span', { className: 'dsh-ac-wf-chevron', 'aria-hidden': true }, filesOpen ? '▾' : '▸'),
              h('span', { className: 'dsh-ac-wf-title' }, '工作文件'),
              h('span', { className: 'dsh-ac-wf-summary' }, `共 ${allFiles.length} 个 · 已选 ${count} 个`),
              h('span', { className: 'dsh-ac-wf-hint' }, filesOpen ? '收起' : '展开'))),
          allFiles.length === 0
            ? h('div', { className: 'dsh-ac-wf-empty' }, '没有从这些会话中识别到工作文件。')
            : filesOpen ? h('div', { className: 'dsh-ac-wf-body', id: 'dsh-ac-batch-workfiles' },
              plans.map((plan) => {
                const planFiles = allFiles.filter((file) => file.sessionId === plan.sessionId);
                if (planFiles.length === 0) return null;
                return h('div', { className: 'dsh-ac-batch-group', key: plan.sessionId },
                  h('div', { className: 'dsh-ac-batch-session' },
                    plan.title || '未命名会话',
                    h('span', { className: 'dsh-ac-muted' }, ` · ${plan.workspaceTitle || '未分组'}`)),
                  h('div', { className: 'dsh-ac-list' }, planFiles.map((file) => {
                    const disabled = !file.safe || file.shared || file.outsideRoot || !file.exists;
                    return h('label', { className: 'dsh-ac-file', key: file.key },
                      h('input', {
                        type: 'checkbox',
                        checked: selected.has(file.key),
                        disabled,
                        onChange: () => toggle(file.key),
                      }),
                      h('span', { className: 'dsh-ac-file-body' },
                        h('div', { className: 'dsh-ac-file-path' }, file.relative || file.path),
                        h('div', { className: 'dsh-ac-file-meta' },
                          h('span', null, categoryLabel(file)),
                          disabled ? h('span', { className: 'dsh-ac-pill dsh-ac-pill-warn' }, '不可清理') : null,
                          file.exists ? h('span', null, formatBytes(file.size)) : null,
                          h('span', null, file.evidence === 'workspace-changes' ? '变更记录' : '会话日志'))));
                  })));
              })) : null),
        h('p', null, '只处理清单里勾选的单个文件，不删整个文件夹或工作区根目录。共用、已不存在或工作区外的文件不可选；来源不确定的文件默认不勾选，可用“全选”一并选中。取消勾选“同时删除对话记录”时，只清理勾选的工作文件，没有勾选文件的会话会保留。已经发出、同步或备份到别处的副本不会被撤回。'),
        error ? h('div', { className: 'dsh-ac-err' }, error) : null);
    }

    function ArchivedView({ data, reload }) {
      const [collapsed, setCollapsed] = useState(() => new Set());
      const [selectedIds, setSelectedIds] = useState(() => new Set());
      const [dialog, setDialog] = useState(null);
      const [error, setError] = useState('');
      const [busyId, setBusyId] = useState('');
      const [batchBusy, setBatchBusy] = useState(false);
      const groups = useMemo(() => {
        const map = new Map();
        for (const session of data.sessions) {
          const key = session.workspaceTitle || '未分组';
          if (!map.has(key)) map.set(key, []);
          map.get(key).push(session);
        }
        return [...map.entries()];
      }, [data.sessions]);
      useEffect(() => {
        setSelectedIds((current) => {
          const valid = new Set(data.sessions.map((session) => session.sessionId));
          const next = new Set([...current].filter((id) => valid.has(id)));
          return next.size === current.size ? current : next;
        });
      }, [data.sessions]);
      const selectedCount = data.sessions.reduce((total, session) => total + (selectedIds.has(session.sessionId) ? 1 : 0), 0);
      const allSelected = data.sessions.length > 0 && selectedCount === data.sessions.length;
      const someSelected = selectedCount > 0;
      const toggleSelected = (sessionId) => {
        setSelectedIds((current) => {
          const next = new Set(current);
          if (next.has(sessionId)) next.delete(sessionId);
          else next.add(sessionId);
          return next;
        });
      };
      const toggleSelectAll = () => {
        setSelectedIds(allSelected ? new Set() : new Set(data.sessions.map((session) => session.sessionId)));
      };
      const toggleGroup = (key) => {
        setCollapsed((current) => {
          const next = new Set(current);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        });
      };
      const unarchive = async (session) => {
        setBusyId(session.sessionId);
        setError('');
        try {
          await api('unarchive', { sessionId: session.sessionId });
          await reload();
          setSelectedIds((current) => {
            if (!current.has(session.sessionId)) return current;
            const next = new Set(current);
            next.delete(session.sessionId);
            return next;
          });
        } catch (err) {
          setError(err.message || String(err));
        } finally {
          setBusyId('');
        }
      };
      const prepare = async (session) => {
        setBusyId(session.sessionId);
        setError('');
        try {
          const plan = await api('prepare-delete', { sessionId: session.sessionId });
          setDialog({ type: 'delete', plan });
        } catch (err) {
          setError(err.message || String(err));
        } finally {
          setBusyId('');
        }
      };
      const prepareBatch = async () => {
        if (batchBusy) return;
        const sessionIds = data.sessions.map((session) => session.sessionId).filter((id) => selectedIds.has(id));
        if (sessionIds.length === 0) return;
        setBatchBusy(true);
        setError('');
        try {
          const result = await api('prepare-batch-delete', { sessionIds });
          setDialog({ type: 'batch-delete', plans: result.sessions || [] });
        } catch (err) {
          setError(err.status === 404 || err.status === 405
            ? '批量删除接口还没加载，请到 Plugins 把“归档与清理”停用再启用，或重启 DSH 后再试。'
            : (err.message || String(err)));
        } finally {
          setBatchBusy(false);
        }
      };
      if (data.sessions.length === 0) {
        return h('div', { className: 'dsh-ac-card dsh-ac-empty' }, '还没有归档会话。在会话菜单里点“归档”，或点“归档并设置清理…”指定范围。');
      }
      return h(React.Fragment, null,
        error ? h('div', { className: 'dsh-ac-err' }, error) : null,
        h('div', { className: 'dsh-ac-bulkbar' },
          h('label', { className: 'dsh-ac-bulk-all', title: '全选所有归档会话' },
            h('input', {
              type: 'checkbox',
              checked: allSelected,
              ref: (node) => { if (node) node.indeterminate = someSelected && !allSelected; },
              'aria-label': '全选所有归档会话',
              onChange: toggleSelectAll,
            }),
            h('span', null, '全选')),
          h('span', { className: 'dsh-ac-bulk-count' }, selectedCount > 0
            ? `已选 ${selectedCount} / ${data.sessions.length} 个`
            : `共 ${data.sessions.length} 个归档会话`),
          h('button', {
            className: 'dsh-ac-btn dsh-ac-btn-danger', type: 'button', disabled: selectedCount === 0 || batchBusy,
            onClick: () => void prepareBatch(),
          }, batchBusy ? '正在准备…' : `批量删除${selectedCount > 0 ? `（${selectedCount}）` : ''}…`)),
        groups.map(([workspace, sessions]) => {
          const isCollapsed = collapsed.has(workspace);
          return h('div', { className: 'dsh-ac-card dsh-ac-group', key: workspace },
            h('button', { className: 'dsh-ac-group-head', type: 'button', onClick: () => toggleGroup(workspace), 'aria-expanded': !isCollapsed },
              h('span', null, `${isCollapsed ? '▸' : '▾'} ${workspace}`),
              h('span', { className: 'dsh-ac-muted' }, `${sessions.length} 个会话`)),
            isCollapsed ? null : sessions.map((session) => h('div', { className: 'dsh-ac-row', key: session.sessionId },
              h('label', { className: 'dsh-ac-row-check', title: `选择会话：${session.title || '未命名会话'}` },
                h('input', {
                  type: 'checkbox',
                  checked: selectedIds.has(session.sessionId),
                  'aria-label': `选择会话：${session.title || '未命名会话'}`,
                  onChange: () => toggleSelected(session.sessionId),
                })),
              h('div', { className: 'dsh-ac-row-main' },
                h('div', { className: 'dsh-ac-row-title' }, session.title || '未命名会话'),
                h('div', { className: 'dsh-ac-row-meta' },
                  h('span', null, `归档 ${formatDate(session.policy.archivedAt)}`),
                  h('span', null, remainingText(session.policy)),
                  h('span', null, `到期处理：${policySummary(session.policy)}`),
                  session.fileCount ? h('span', null, `工作文件记录 ${session.fileCount} 个`) : null),
                h('div', { className: 'dsh-ac-row-actions' },
                  h('button', {
                    className: 'dsh-ac-btn', type: 'button', disabled: busyId === session.sessionId,
                    onClick: () => setDialog({ type: 'policy', session }),
                  }, '设置'),
                  h('button', {
                    className: 'dsh-ac-btn', type: 'button', disabled: busyId === session.sessionId,
                    onClick: () => void unarchive(session),
                  }, busyId === session.sessionId ? '处理中…' : '取消归档'),
                  h('button', {
                    className: 'dsh-ac-btn dsh-ac-btn-danger', type: 'button', disabled: busyId === session.sessionId,
                    onClick: () => void prepare(session),
                  }, '删除…'))))));
        }),
        dialog?.type === 'delete' ? h(DeleteDialog, {
          modal: dialog,
          onClose: () => setDialog(null),
          onDone: async () => {
            await reload();
            setSelectedIds((current) => {
              if (!current.has(dialog.plan.sessionId)) return current;
              const next = new Set(current);
              next.delete(dialog.plan.sessionId);
              return next;
            });
          },
        }) : null,
        dialog?.type === 'batch-delete' ? h(BatchDeleteDialog, {
          modal: dialog,
          onClose: () => setDialog(null),
          onDone: async (result) => {
            await reload();
            setSelectedIds(new Set());
            if (result?.failed?.length) {
              const first = result.failed.slice(0, 3).map((item) => `${item.title || item.sessionId}：${item.message}`).join('；');
              const more = result.failed.length > 3 ? `；其余 ${result.failed.length - 3} 个失败` : '';
              setError(`批量删除完成：成功 ${result.deletedCount ?? 0} 个，失败 ${result.failed.length} 个。${first}${more}`);
            }
          },
        }) : null,
        dialog?.type === 'policy' ? h(PolicyDialog, { modal: dialog, onClose: () => setDialog(null), onDone: reload }) : null);
    }

    function WorkspaceFilesView({ data }) {
      const [workspaceId, setWorkspaceId] = useState(() => data.workspaces.find((item) => item.sessionCount > 0)?.id || data.workspaces[0]?.id || '');
      const [files, setFiles] = useState([]);
      const [truncated, setTruncated] = useState(false);
      const [error, setError] = useState('');
      const [query, setQuery] = useState('');
      const [onlyTemp, setOnlyTemp] = useState(false);
      const [onlyUnreferenced, setOnlyUnreferenced] = useState(false);
      const [busy, setBusy] = useState(false);
      const load = useCallback(async (id) => {
        if (!id) return;
        setBusy(true);
        setError('');
        try {
          const result = await api('workspace-files', { workspaceId: id });
          setFiles(result.files || []);
          setTruncated(Boolean(result.truncated));
        } catch (err) {
          setError(err.message || String(err));
          setFiles([]);
        } finally {
          setBusy(false);
        }
      }, []);
      useEffect(() => {
        if (workspaceId) void load(workspaceId);
      }, [workspaceId, load]);
      const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        return files.filter((file) => {
          if (q && !file.relative.toLowerCase().includes(q)) return false;
          if (onlyTemp && !file.likelyTemp) return false;
          if (onlyUnreferenced && (file.sessionRefs?.length ?? 0) > 0) return false;
          return true;
        });
      }, [files, query, onlyTemp, onlyUnreferenced]);
      const copyPath = async (value) => {
        try { await navigator.clipboard.writeText(value); } catch {}
      };
      return h('div', { className: 'dsh-ac-card dsh-ac-files-view' },
        h('div', { className: 'dsh-ac-toolbar-row' },
          h('span', { className: 'dsh-ac-muted', style: { fontSize: 12 } }, '工作区'),
          h('select', {
            className: 'dsh-ac-select', value: workspaceId,
            onChange: (event) => setWorkspaceId(event.target.value),
          }, data.workspaces.map((workspace) => h('option', { key: workspace.id, value: workspace.id }, `${workspace.title} · ${workspace.sessionCount} 个会话`))),
          h('button', { className: 'dsh-ac-btn', type: 'button', onClick: () => void load(workspaceId), disabled: busy || !workspaceId }, busy ? '读取中…' : '刷新')),
        h('div', { className: 'dsh-ac-toolbar-row' },
          h('input', { className: 'dsh-ac-input', placeholder: '按路径筛选，例如 .py、tmp、报告', value: query, onChange: (event) => setQuery(event.target.value) }),
          h(CheckField, { checked: onlyTemp, onChange: setOnlyTemp }, '只看疑似临时/备份'),
          h(CheckField, { checked: onlyUnreferenced, onChange: setOnlyUnreferenced }, '只看未在会话记录中出现')),
        h('p', null, '“未在会话记录中出现”只是整理线索，不代表文件一定没用；“疑似临时/备份”只按文件名提示，不会自动删除。'),
        error ? h('div', { className: 'dsh-ac-err' }, error) : null,
        truncated ? h('div', { className: 'dsh-ac-warn' }, '文件较多，只显示了前 500 个。') : null,
        filtered.length === 0
          ? h('div', { className: 'dsh-ac-empty' }, busy ? '正在读取工作区文件…' : '没有符合条件的文件。')
          : h('div', { className: 'dsh-ac-list' }, filtered.map((file) => h('div', { className: 'dsh-ac-file', key: file.path },
            h('span', { className: 'dsh-ac-file-body' },
              h('div', { className: 'dsh-ac-file-path' }, file.relative),
              h('div', { className: 'dsh-ac-file-meta' },
                h('span', null, formatBytes(file.size)),
                h('span', null, formatDate(file.mtimeMs)),
                h('span', null, (file.sessionRefs?.length ?? 0) > 0 ? `会话记录中出现 · ${file.sessionRefs.length} 个会话` : '未在会话记录中出现'),
                file.likelyTemp ? h('span', { className: 'dsh-ac-pill dsh-ac-pill-warn' }, '疑似临时/备份') : null,
                h('button', { className: 'dsh-ac-link', type: 'button', onClick: () => void copyPath(file.path) }, '复制路径')))))));
    }

    function AttachmentScanSummary({ scan, eligibleCount, eligibleBytes, cacheBytes }) {
      return h(React.Fragment, null,
        scan.failedSessions > 0 ? h('div', { className: 'dsh-ac-warn' }, `有 ${scan.failedSessions} 个会话日志读取失败，无法确认附件引用，已禁止清理。`) : null,
        h('div', { className: 'dsh-ac-row-meta', style: { margin: '12px 0' } },
          h('span', { className: 'dsh-ac-pill' }, `已扫描会话 ${scan.scannedSessions}/${scan.totalSessions}`),
          h('span', { className: 'dsh-ac-pill' }, `图片附件 ${scan.images.totalCount} 个 · ${formatBytes(scan.images.totalBytes)}`),
          h('span', { className: 'dsh-ac-pill dsh-ac-pill-warn' }, `未引用 ${scan.images.unreferencedCount} 个 · ${formatBytes(scan.images.unreferencedBytes)}`),
          scan.images.recentCount > 0 ? h('span', { className: 'dsh-ac-pill dsh-ac-pill-warn' }, `其中最近新增 ${scan.images.recentCount} 个先保留`) : null,
          h('span', { className: 'dsh-ac-pill' }, `通用文件对象 ${scan.fileObjects.totalCount} 个 · ${formatBytes(scan.fileObjects.totalBytes)}`),
          h('span', { className: 'dsh-ac-pill' }, `请求图片缓存 ${scan.requestCache.files} 个 · ${formatBytes(scan.requestCache.bytes)}`)),
        h('p', null, `当前可清理：${eligibleCount} 个超过 10 分钟仍未引用的附件（${formatBytes(eligibleBytes)}），以及请求图片缓存 ${formatBytes(cacheBytes)}。`));
    }

    function AttachmentsView({ data }) {
      const [scan, setScan] = useState(null);
      const [busy, setBusy] = useState('');
      const [error, setError] = useState('');
      const [confirming, setConfirming] = useState(false);
      const [result, setResult] = useState(null);
      const minAgeMinutes = 10;
      const scanNow = useCallback(async () => {
        setBusy('scan');
        setError('');
        try {
          const next = await api('attachments-scan', { minAgeMinutes });
          setScan(next);
        } catch (err) {
          setError(err.message || String(err));
        } finally {
          setBusy('');
        }
      }, []);
      useEffect(() => { void scanNow(); }, [scanNow]);
      const eligibleCount = (scan?.images?.eligibleCount ?? 0) + (scan?.fileObjects?.eligibleCount ?? 0);
      const eligibleBytes = (scan?.images?.eligibleBytes ?? 0) + (scan?.fileObjects?.eligibleBytes ?? 0);
      const cacheFiles = scan?.requestCache?.files ?? 0;
      const cacheBytes = scan?.requestCache?.bytes ?? 0;
      const canCleanup = Boolean(scan?.supported) && (scan?.failedSessions ?? 0) === 0 && (eligibleCount > 0 || cacheFiles > 0);
      const cleanup = async () => {
        if (busy) return;
        setBusy('cleanup');
        setError('');
        try {
          const next = await api('attachments-cleanup', { minAgeMinutes });
          setResult(next);
          setConfirming(false);
          await scanNow();
        } catch (err) {
          setError(err.message || String(err));
        } finally {
          setBusy('');
        }
      };
      return h(React.Fragment, null,
        h('div', { className: 'dsh-ac-card dsh-ac-files-view' },
          h('div', { className: 'dsh-ac-toolbar-row' },
            h('span', { style: { fontWeight: 600, fontSize: 13 } }, '附件回收'),
            h('button', { className: 'dsh-ac-btn', type: 'button', onClick: () => void scanNow(), disabled: Boolean(busy) }, busy === 'scan' ? '正在扫描…' : '重新扫描'),
            h('button', { className: 'dsh-ac-btn dsh-ac-btn-danger', type: 'button', disabled: Boolean(busy) || !canCleanup, onClick: () => setConfirming(true) }, busy === 'cleanup' ? '正在清理…' : '清理未引用附件…')),
          h('p', null, '附件是你曾经上传到对话里的图片和文件（不是你工作区里的文件）。DSH 删除会话时不会自动删除它们；这里按“是否仍被任何剩余会话引用”来回收。'),
          h('p', null, '只清理超过 10 分钟仍没有被任何会话引用的附件；最近 10 分钟内新上传的会先保留，避免误删还没发送的内容。清理时也会清空请求图片缓存（之后按需自动重建）。'),
          error ? h('div', { className: 'dsh-ac-err' }, error) : null,
          !scan ? h('div', { className: 'dsh-ac-empty' }, busy ? '正在扫描会话和附件…' : '尚未扫描。') : null,
          scan && !scan.supported ? h('div', { className: 'dsh-ac-warn' }, scan.reason || '当前 DSH 的附件存储不可用，附件已保留。') : null,
          scan && scan.supported ? h(AttachmentScanSummary, { scan, eligibleCount, eligibleBytes, cacheBytes }) : null),
        result ? h('div', { className: 'dsh-ac-card dsh-ac-notices' },
          h('div', { style: { fontWeight: 600, marginBottom: 4 } }, '上次清理结果'),
          h('div', { className: 'dsh-ac-notice' }, `已删除附件对象 ${result.deleted?.objects ?? 0} 个（${formatBytes(result.deleted?.bytes ?? 0)}），请求图片缓存 ${result.deleted?.requestCacheFiles ?? 0} 个（${formatBytes(result.deleted?.requestCacheBytes ?? 0)}）。`),
          (result.deleted?.failures?.length || result.deleted?.cacheFailures?.length)
            ? h('div', { className: 'dsh-ac-notice' }, `有 ${(result.deleted?.failures?.length ?? 0) + (result.deleted?.cacheFailures?.length ?? 0)} 个文件未能删除，已保留，可稍后重新扫描再试。`)
            : null) : null,
        confirming && scan ? h(ModalShell, {
          title: '清理未引用附件',
          onClose: () => setConfirming(false),
          busy: Boolean(busy),
          footer: h('div', { className: 'dsh-ac-actions' },
            h('button', { className: 'dsh-ac-btn', type: 'button', onClick: () => setConfirming(false), disabled: Boolean(busy) }, '取消'),
            h('button', { className: 'dsh-ac-btn dsh-ac-btn-danger', type: 'button', disabled: Boolean(busy), onClick: () => void cleanup() }, busy === 'cleanup' ? '正在清理…' : '清理')),
        },
          h('p', null, `将永久删除 ${eligibleCount} 个未被任何剩余会话引用、且超过 10 分钟的附件文件（${formatBytes(eligibleBytes)}），并清空请求图片缓存（${formatBytes(cacheBytes)}）。`),
          h('p', null, `仍被会话引用的附件会保留；最近 10 分钟内新上传的 ${scan.images.recentCount ?? 0} 个未引用图片也会先保留。此操作不能从系统回收站恢复。`),
          error ? h('div', { className: 'dsh-ac-err' }, error) : null) : null);
    }

    function MainPanel() {
      const { data, error, reload } = useArchiveState(5000);
      const [tab, setTab] = useState('archived');
      if (!data) {
        return h('div', { className: 'dsh-ac-root' }, h(Styles), h('div', { className: 'dsh-ac-inner' },
          h('h1', { className: 'dsh-ac-title' }, '归档与清理'),
          h('div', { className: 'dsh-ac-card dsh-ac-empty' }, error || '正在读取归档信息…')));
      }
      const compat = data.compat || {};
      return h('div', { className: 'dsh-ac-root' }, h(Styles), h('div', { className: 'dsh-ac-inner' },
        h('div', { className: 'dsh-ac-header' },
          h('div', null,
            h('h1', { className: 'dsh-ac-title' }, '归档与清理'),
            h('p', { className: 'dsh-ac-sub' }, '归档时设置到期范围；在这里随时手动删除，或查看工作区文件。')),
          h('button', { className: 'dsh-ac-btn', type: 'button', onClick: () => void reload() }, '刷新')),
        error ? h('div', { className: 'dsh-ac-err' }, error) : null,
        h('div', { className: 'dsh-ac-row-meta', style: { marginBottom: 10 } },
          h('span', { className: `dsh-ac-pill ${compat.core?.ok ? 'dsh-ac-pill-ok' : 'dsh-ac-pill-err'}` }, compat.core?.ok ? '核心功能正常' : '核心功能不完整'),
          compat.deep?.projectionCache ? h('span', { className: 'dsh-ac-pill dsh-ac-pill-ok' }, '投影缓存可清理') : h('span', { className: 'dsh-ac-pill dsh-ac-pill-warn' }, '投影缓存跳过'),
          compat.deep?.autoResume ? h('span', { className: 'dsh-ac-pill dsh-ac-pill-ok' }, '恢复标记可清理') : h('span', { className: 'dsh-ac-pill dsh-ac-pill-warn' }, '恢复标记跳过'),
          compat.deep?.attachments ? h('span', { className: 'dsh-ac-pill dsh-ac-pill-ok' }, '附件回收可用') : h('span', { className: 'dsh-ac-pill dsh-ac-pill-warn' }, '附件回收跳过'),
          compat.fileTrash?.ok ? h('span', { className: 'dsh-ac-pill dsh-ac-pill-ok' }, '回收站可用') : h('span', { className: 'dsh-ac-pill dsh-ac-pill-warn' }, '回收站不可用'),
          h('span', { className: 'dsh-ac-pill' }, compat.version?.running
            ? `DSH ${compat.version.running} · 支持 ${compat.version.supported || ''}`
            : `支持 ${compat.version?.supported || '^0.4.0-rc.1'}`)),
        h('div', { className: 'dsh-ac-tabs', role: 'tablist' },
          h('button', { className: `dsh-ac-tab ${tab === 'archived' ? 'dsh-ac-tab-on' : ''}`, type: 'button', role: 'tab', onClick: () => setTab('archived') }, `归档会话 ${data.sessions.length}`),
          h('button', { className: `dsh-ac-tab ${tab === 'files' ? 'dsh-ac-tab-on' : ''}`, type: 'button', role: 'tab', onClick: () => setTab('files') }, '工作区文件'),
          h('button', { className: `dsh-ac-tab ${tab === 'attachments' ? 'dsh-ac-tab-on' : ''}`, type: 'button', role: 'tab', onClick: () => setTab('attachments') }, '附件回收')),
        tab === 'archived'
          ? h(ArchivedView, { data, reload })
          : tab === 'files' ? h(WorkspaceFilesView, { data }) : h(AttachmentsView, { data }),
        data.notices?.length ? h('div', { className: 'dsh-ac-card dsh-ac-notices' },
          h('div', { style: { fontWeight: 600, marginBottom: 4 } }, '最近处理结果'),
          data.notices.map((notice, index) => h('div', { className: 'dsh-ac-notice', key: index }, notice))) : null));
    }

    function Overlay() {
      const [modal, close] = useModal();
      if (!modal) return null;
      if (modal.type === 'archive') return h(ArchiveDialog, { modal, onClose: close });
      return null;
    }

    function SessionMenuRow(props) {
      const menuState = typeof props.useMenuOpenState === 'function' ? props.useMenuOpenState() : null;
      const setMenuOpen = Array.isArray(menuState)
        ? menuState[1]
        : (typeof menuState === 'function' ? menuState : (menuState?.setMenuOpen || menuState?.setOpen));
      const open = () => {
        try {
          if (typeof setMenuOpen === 'function') setMenuOpen(false);
          else if (typeof menuState?.close === 'function') menuState.close();
          else if (typeof menuState?.closeMenu === 'function') menuState.closeMenu();
          else if (typeof props.onDismiss === 'function') props.onDismiss();
          else if (typeof props.onClose === 'function') props.onClose();
        } catch {}
        setModal({ type: 'archive', sessionId: props.sessionId, title: props.displayTitle || '' });
      };
      return h('button', {
        className: 'dsh-ac-menu-row', type: 'button', role: 'menuitem', tabIndex: -1, onClick: open,
      }, '归档并设置清理…');
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        try {
          navigateToArchive = () => {
            try { ctx.get('layout')?.selectPanel('archive-cleanup'); } catch {}
          };
        } catch {}
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'archive-cleanup', order: 5, label: () => '归档与清理',
        }, PanelIcon));
        ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
          name: 'sidebar.panellist.trailing', id: 'archive-cleanup',
        }, Trailing));
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main', key: 'archive-cleanup',
        }, MainPanel));
        ctx.slots.inject('sidebar.workspaces.session.menu.item', () => ctx.slots.register({
          name: 'sidebar.workspaces.session.menu.item', id: 'archive-cleanup-session-menu', order: 1,
        }, SessionMenuRow));
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'archive-cleanup-overlay',
        }, Overlay));
      },
    };
  },
});
