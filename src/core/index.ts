export { compareSnapshots } from './diff';
export {
  type AgentPromptOptions,
  exportAgentPrompt,
  exportJsonReport,
  exportTextSummary,
} from './export';
export {
  type ElementDiffGroup,
  type GroupDiffOptions,
  type GroupedDiff,
  groupDiffForReview,
  type UniformShiftCluster,
} from './group';
export {
  clearHistoryBaseline,
  createEditHistory,
  type EditHistoryEntry,
  type EditHistoryState,
  getCurrentHistoryEntry,
  isViewingLatestStep,
  pinHistoryBaseline,
  pushEditHistory,
  stepEditHistory,
} from './history';
export {
  type Change,
  type ChangeKind,
  type Diff,
  type DiffOptions,
  type DiffSummary,
  type ExportChange,
  type ExportReport,
  type IncomparableReason,
  type MatchConfidence,
  type NodeRecord,
  type Rect,
  SCHEMA_VERSION,
  type SettleReason,
  type Snapshot,
  type StyleDelta,
  type StyleSnapshot,
  type TruncationReason,
  type TruncationReport,
  type ViewportMeta,
  WHITELISTED_STYLE_PROPS,
  type WhitelistedStyleProp,
} from './types';
