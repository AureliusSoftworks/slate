export {
  SLATE_ADVISORY_MESSAGE_CAP,
  SLATE_CONTEXT_TOKEN_BUDGET,
  SLATE_CONTINUITY_CAPABILITY_VERSION,
  SLATE_AUTHOR_CALL_TIMEOUT_MS,
  SLATE_AUTHOR_MAX_OUTPUT_TOKENS,
  SLATE_AUTHOR_MODELS,
  SLATE_DETERMINISTIC_MODEL,
  SLATE_DETERMINISTIC_PROVIDER,
  SLATE_FULL_BOOK_PAGE_CHARACTERS,
  SLATE_LOCAL_OWNER_ID,
  SLATE_PROJECT_ARCHIVE_FORMAT,
  SLATE_RECOMMENDER_MAX_CHARACTERS,
  SLATE_RECOVERY_DAILY_GENERATIONS,
  SLATE_RECOVERY_FIVE_MINUTE_GENERATIONS,
  SLATE_RECOVERY_HOURLY_GENERATIONS,
  SLATE_RECOVERY_MONTHLY_GENERATIONS,
  SLATE_RETURN_SESSION_HOURS,
  SLATE_REVIEW_EXPORT_FORMAT,
  SLATE_REVIEW_GUEST_CAP,
  SLATE_REVIEW_READER_CAP,
  SLATE_SCOPE_WORD_TARGETS,
} from "./constants.js";
export type { SlateDirectionScope } from "./constants.js";
export { transformSlateLockedRangesForTextEdit } from "./locks.js";
export type { SlateLockedRange } from "./locks.js";
export { projectSlateSectionHierarchy } from "./hierarchy.js";
export type {
  SlateHierarchyProjection,
  SlateHierarchySection,
  SlateSectionKind,
} from "./hierarchy.js";
export {
  SLATE_MODEL_PROVIDERS,
  SLATE_PROVIDER_ACCESS_MODES,
  SLATE_PROVIDER_SECRET_MIN_LENGTH,
  SlateProviderAccessError,
  assertSlateProviderAccess,
  isSlateModelProvider,
  redactSlateSecrets,
} from "./providerAccess.js";
export type {
  SlateModelProvider,
  SlateProviderAccess,
  SlateProviderAccessMode,
} from "./providerAccess.js";
export { slateCanonicalJson, slateSha256 } from "./hash.js";
export {
  documentFromProse,
  hashSlateSectionDocument,
  slateSectionDocumentToPlainText,
} from "./document.js";
export type { SlateSectionDocumentV1, SlateSectionHashes } from "./document.js";
export {
  SLATE_IMPORTED_MANUSCRIPT_TITLE,
  splitSlateImportedManuscript,
} from "./importManuscript.js";
export type { SlateImportedManuscriptSection } from "./importManuscript.js";
export {
  SLATE_WILDCARD_CATALOG,
  resolveSlateSpark,
  workingTitleFromSpark,
} from "./wildcards.js";
export type { SlateResolvedSpark, SlateWildcardName } from "./wildcards.js";
export {
  SLATE_PROOF_FIXES,
  parseSlateProofDefault,
  proofreadSlateSelection,
  slateInputSuggestion,
  slateProofChangeIsCosmetic,
} from "./proofreader.js";
export type { SlateProofPermission, SlateProofreading } from "./proofreader.js";
export {
  SLATE_ASSISTANT_PAUSE_MS,
  followSlatePage,
  interpretSlateAssistant,
} from "./assistant.js";
export type { SlateAssistantIntent } from "./assistant.js";
export {
  parseSlateDeviceSignIn,
  slateLoginStatusSignedIn,
  slateSubscriptionSignIn,
} from "./signIn.js";
export type { SlateDeviceSignIn } from "./signIn.js";
export { projectSlateContractMap, slateFileDataBlock } from "./contracts.js";
export { answerSlateShelfChat } from "./shelfChat.js";
export { sparkSlateTurn } from "./spark.js";
export type { SlateSparkTurn } from "./spark.js";
export type { SlateShelfProject, SlateWorkflowCommand } from "./shelfChat.js";
export {
  SLATE_APP_VERSION,
  SLATE_RELEASE_APPS,
  compareSlateVersions,
  slateReleaseChannel,
  slateUpdateOffer,
} from "./release.js";
export type { SlateReleaseChannel, SlateUpdateOffer } from "./release.js";
export {
  SLATE_VOICE_LOCAL_NOTE,
  SLATE_VOICE_SAMPLE_LIMIT,
  SLATE_VOICE_VECTOR_STORE,
  shapeSlateAuthorVoice,
  slateVoiceEnding,
  slateVoiceKeepsToken,
} from "./voice.js";
export type { SlateVoiceSample } from "./voice.js";
export type {
  SlateContractChunk,
  SlateContractFact,
  SlateContractFile,
  SlateContractLink,
  SlateContractMap,
} from "./contracts.js";
export { authorSlateComposer } from "./author.js";
export type { SlateAuthorQuestion, SlateAuthorResult } from "./author.js";
export {
  composeDeterministicDraft,
  composeDeterministicRevision,
  proposePremise,
  proposeSpine,
} from "./composer.js";
export type { SlateProposalDraft, SlateRevisionAction } from "./composer.js";
