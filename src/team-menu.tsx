/** React rows and detail panes in DSH's model/reasoning menu. */
import { Fragment, useEffect, useMemo, useState } from 'react';
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client';
import type {} from '@deepseek-ai/dsh-client-ui-session/client';
import type { PresetRow } from './preset-policy.ts';
import type { PresetDisplayText, TeamMenuOption, TeamMenuRowState } from './team-menu-data.ts';
import { loadTeamMenuData, saveTeamMenuChoice } from './team-menu-data.ts';
import type {
  TeamMenuChoice,
  TeamMenuData,
  TeamMenuLabels,
  TeamMenuKind,
} from './team-menu-data.ts';

const zh = {
  rowPreset: 'Team 预设',
  rowModel: 'Team 模型',
  rowEffort: 'Team 推理等级',
  loading: '加载中…',
  retry: '重试',
  unavailable: '不可用',
  follow: '跟随主 Agent',
  modelDefault: '模型默认',
  readOnly: '当前设置只读',
  missing: 'Team 插件尚未就绪，请刷新页面后重试',
  catalogUnavailable: 'Agent 预设目录不可用',
  saveUnavailable: 'Team 设置保存接口不可用',
  noModel: '当前没有可用模型',
  searchPreset: '搜索 Team 预设…',
  searchModel: '搜索 Team 模型…',
  searchEffort: '搜索 Team 推理等级…',
  empty: '暂无可用选项',
  noResults: '没有匹配的选项',
  presetStandardName: '标准模式',
  presetStandardDescription: '处理代码、文件和资料，适合大多数任务。',
  presetPtcName: 'PTC 模式',
  presetPtcDescription: '包含标准模式的所有能力，更适合批量调用工具。',
  presetMinimalName: '极简模式',
  presetMinimalDescription: 'Agent 仅使用终端工具完成任务。',
  presetCordisName: '创造模式',
  presetCordisDescription: '用对话定制 DSH。',
} as const;
const en: Record<keyof typeof zh, string> = {
  rowPreset: 'Team preset',
  rowModel: 'Team model',
  rowEffort: 'Team reasoning effort',
  loading: 'Loading…',
  retry: 'Retry',
  unavailable: 'Unavailable',
  follow: 'Follow main Agent',
  modelDefault: 'Model default',
  readOnly: 'Settings are read-only',
  missing: 'The Team plugin is not ready. Refresh the page and retry.',
  catalogUnavailable: 'The Agent preset catalog is unavailable',
  saveUnavailable: 'The Team settings saving API is unavailable',
  noModel: 'No available model',
  searchPreset: 'Search Team presets…',
  searchModel: 'Search Team models…',
  searchEffort: 'Search Team reasoning efforts…',
  empty: 'No options',
  noResults: 'No matching options',
  presetStandardName: 'Standard mode',
  presetStandardDescription: 'Work with code, files, and information. Suitable for most tasks.',
  presetPtcName: 'PTC mode',
  presetPtcDescription: 'Includes all Standard mode capabilities, better suited to batch tool calls.',
  presetMinimalName: 'Minimal mode',
  presetMinimalDescription: 'The agent works using only a terminal tool.',
  presetCordisName: 'Creator mode',
  presetCordisDescription: 'Customize DSH through conversation.',
};

export type TeamMenuKey = keyof typeof zh;
export const teamPaneKey = (kind: TeamMenuKind): string => `team-${kind}`;

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'agentTeamMenu': TeamMenuKey;
  }
}

export const teamMenuLocale = { zh, en };

/** Session-independent controller shared by the model-menu rows. */
export class TeamMenuController {
  constructor(
    private readonly ctx: Parameters<typeof loadTeamMenuData>[0],
    private readonly labels: TeamMenuLabels,
    private readonly displayPreset: (row: PresetRow) => PresetDisplayText,
  ) {}

  load(sessionId: string): Promise<TeamMenuData> {
    return loadTeamMenuData(this.ctx, sessionId, this.labels, this.displayPreset);
  }

  /** Persist one choice from a model-menu detail pane. */
  save(sessionId: string, choice: TeamMenuChoice, revision: number): Promise<void> {
    return saveTeamMenuChoice(this.ctx, sessionId, choice, revision, this.labels);
  }
}

type MenuRowsProps = PropsRuntime<'conversation.input.model.options'>
  & PropsLocale<'agentTeamMenu'>
  & { controller: TeamMenuController };

const rowStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: 12,
  width: '100%',
  minHeight: 34,
  padding: '0 8px',
  border: 0,
  borderRadius: 'var(--dsw-radius-md)',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: 13,
  lineHeight: '20px',
  textAlign: 'left',
  cursor: 'pointer',
};
const valueStyle: CSSProperties = {
  maxWidth: '58%',
  overflow: 'hidden',
  color: 'var(--dsw-alias-label-caption)',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

/** Render the three Team settings rows only in a root conversation. */
export function TeamSettingsRows(props: MenuRowsProps) {
  const { controller, sessionId, locked, openPane, t } = props;
  const addressedChild = props.useSession(snapshot => snapshot.subagent !== null);
  const listedChild = props.useSessions(state => state.byId[sessionId]?.origin === 'subagent');
  const [data, setData] = useState<TeamMenuData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    void controller.load(sessionId).then(value => {
      if (live) setData(value);
    }, (reason: unknown) => {
      if (live) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { live = false; };
  }, [controller, sessionId]);

  if (addressedChild || listedChild) return null;

  const presetError = data?.preset.error ?? error;
  const modelError = data?.model.error ?? error;
  const effortError = data?.effort.error ?? error;
  const rows: readonly { kind: TeamMenuKind; label: string; value: string; rowError?: string }[] = [
    { kind: 'preset', label: t('rowPreset'), value: data?.preset.current ?? t('loading'),
      ...(presetError === null || presetError === undefined ? {} : { rowError: presetError }) },
    { kind: 'model', label: t('rowModel'), value: data?.model.current ?? t('loading'),
      ...(modelError === null || modelError === undefined ? {} : { rowError: modelError }) },
    { kind: 'effort', label: t('rowEffort'), value: data?.effort.current ?? t('loading'),
      ...(effortError === null || effortError === undefined ? {} : { rowError: effortError }) },
  ];

  return (
    <div data-dsh-team-settings-rows="">
      {rows.map((row, index) => {
        const unavailable = error !== null || row.rowError !== undefined;
        return (
          <button
            key={row.kind}
            type="button"
            role="menuitem"
            disabled={locked}
            aria-haspopup="dialog"
            data-model-menu-pane={teamPaneKey(row.kind)}
            title={row.rowError ?? error ?? undefined}
            style={{
              ...rowStyle,
              ...(index === 0 ? { borderTop: '1px solid var(--dsw-alias-border-l1)', marginTop: 4, paddingTop: 4, minHeight: 38 } : {}),
              ...(locked ? { cursor: 'not-allowed', opacity: 0.55 } : {}),
            }}
            onClick={() => {
              if (locked) return;
              openPane({ key: teamPaneKey(row.kind), title: row.label });
            }}
          >
            <span>{row.label}</span>
            <span style={valueStyle}>{unavailable ? t('unavailable') : row.value}</span>
          </button>
        );
      })}
    </div>
  );
}

type TeamPaneProps = PropsRuntime<'conversation.input.model.pane'>
  & PropsLocale<'agentTeamMenu'>
  & { controller: TeamMenuController; kind: TeamMenuKind };

const paneStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  minWidth: 0,
};
const paneSearchStyle: CSSProperties = {
  boxSizing: 'border-box',
  width: '100%',
  margin: '2px 0 3px',
  border: 0,
  outline: 'none',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  font: 'inherit',
  fontSize: 12,
  lineHeight: '18px',
  padding: '5px 7px',
};
const paneOptionStyle: CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  width: '100%',
  minHeight: 32,
  border: 0,
  borderRadius: 'var(--dsw-radius-md)',
  background: 'transparent',
  color: 'inherit',
  cursor: 'pointer',
  font: 'inherit',
  fontSize: 13,
  lineHeight: '18px',
  padding: '5px 7px',
  textAlign: 'left',
};
const paneDetailStyle: CSSProperties = {
  display: 'block',
  overflow: 'hidden',
  color: 'var(--dsw-alias-label-tertiary)',
  fontSize: 11,
  lineHeight: '15px',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};
const paneAlertStyle: CSSProperties = {
  color: 'var(--dsw-alias-state-error-primary)',
  fontSize: 11,
  lineHeight: '16px',
  padding: '5px 7px',
};
const paneRetryStyle: CSSProperties = {
  marginLeft: 'auto',
  border: '0.5px solid var(--dsw-alias-border-inverted)',
  borderRadius: 'var(--dsw-radius-sm)',
  background: 'transparent',
  color: 'var(--dsw-alias-label-primary)',
  cursor: 'pointer',
  font: 'inherit',
  fontSize: 11,
  padding: '2px 7px',
};

/** Render one Team choice list inside the composer model-menu detail pane. */
export function TeamSettingsPane(props: TeamPaneProps) {
  const { controller, kind, sessionId, locked, dismiss, reportFailure, t } = props;
  const [data, setData] = useState<TeamMenuRowState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const searchPlaceholder = kind === 'preset'
    ? t('searchPreset')
    : kind === 'model' ? t('searchModel') : t('searchEffort');
  const disabled = locked || busy;

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    setQuery('');
    setHighlightedId(null);
    void controller.load(sessionId).then(value => {
      if (!live) return;
      const row = value[kind];
      setData(row);
      setHighlightedId((row.options.find(option => option.active === true) ?? row.options[0])?.id ?? null);
    }, (reason: unknown) => {
      if (live) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { live = false; };
  }, [controller, kind, sessionId, reload]);

  const options = data?.options ?? [];
  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (needle.length === 0) return options;
    return options.filter(option => [option.label, option.detail, option.group?.name, option.group?.label]
      .some(value => value !== undefined && value.toLocaleLowerCase().includes(needle)));
  }, [options, query]);
  const highlightedIndex = Math.max(0, visible.findIndex(option => option.id === highlightedId));
  const rowError = error ?? data?.error;

  const choose = async (option: TeamMenuOption): Promise<void> => {
    if (disabled || data === null) return;
    setBusy(true);
    setError(null);
    try {
      await controller.save(sessionId, option.choice, data.revision);
      dismiss();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(message);
      reportFailure(message);
    } finally {
      setBusy(false);
    }
  };

  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (visible.length === 0) return;
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const next = (highlightedIndex + direction + visible.length) % visible.length;
      setHighlightedId(visible[next].id);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const option = visible[highlightedIndex];
      if (option !== undefined) void choose(option);
    }
  };

  let lastGroup: string | undefined;
  return (
    <div data-dsh-team-settings-pane={kind} style={paneStyle}>
      <input
        autoFocus
        type="text"
        role="searchbox"
        aria-label={searchPlaceholder}
        placeholder={searchPlaceholder}
        value={query}
        readOnly={busy}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setHighlightedId(null);
        }}
        onKeyDown={onSearchKeyDown}
        style={paneSearchStyle}
      />
      {rowError !== undefined && (
        <div role="alert" style={paneAlertStyle}>
          {rowError}
          <button type="button" style={paneRetryStyle} onClick={() => setReload(value => value + 1)}>
            {t('retry')}
          </button>
        </div>
      )}
      {data === null && rowError === undefined && (
        <div role="status" style={paneAlertStyle}>{t('loading')}</div>
      )}
      {data !== null && visible.length === 0 && (
        <div role="status" style={paneAlertStyle}>{query.trim() === '' ? t('empty') : t('noResults')}</div>
      )}
      {visible.map((option, index) => {
        const group = option.group?.label;
        const showGroup = group !== undefined && group !== lastGroup;
        lastGroup = group;
        const highlighted = index === highlightedIndex;
        return (
          <Fragment key={option.id}>
            {showGroup && (
              <div role="presentation" style={{ ...paneAlertStyle, paddingBottom: 2, paddingTop: 5 }}>
                {group}
              </div>
            )}
            <button
              type="button"
              role="menuitemradio"
              aria-checked={option.active === true}
              disabled={disabled}
              tabIndex={-1}
              title={option.detail}
              style={{ ...paneOptionStyle, ...(highlighted ? { background: 'var(--dsw-alias-interactive-bg-hover)' } : {}),
                ...(disabled ? { cursor: 'not-allowed', opacity: 0.55 } : {}) }}
              onMouseMove={() => { if (!disabled) setHighlightedId(option.id); }}
              onFocus={() => { if (!disabled) setHighlightedId(option.id); }}
              onClick={() => { void choose(option); }}
            >
              <span style={{ display: 'flex', flex: 1, flexDirection: 'column', minWidth: 0 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{option.label}</span>
                {option.detail !== undefined && <span style={paneDetailStyle}>{option.detail}</span>}
              </span>
              {option.active === true && <span aria-hidden="true">✓</span>}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}
