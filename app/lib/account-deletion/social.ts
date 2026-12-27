type SocialDeletionFields = {
  provider?: string | null;
  socialStatus?: string | null;
  appleStatus?: string | null;
  socialUnlinked?: boolean;
};

export type SocialDeletionStatus = {
  provider: string | null;
  status: string;
};

const settings: Readonly<Record<string, string>> = {
  APPLE: "https://support.apple.com/102571",
  GOOGLE: "https://support.google.com/accounts/answer/13533235",
  NAVER: "https://help.naver.com/service/23029/contents/11203",
  KAKAO: "https://privacy.kakao.com/privacy",
};

const statusLabels: Readonly<Record<string, string>> = {
  PENDING: "처리 중",
  SUCCEEDED: "완료",
  NOT_APPLICABLE: "처리 대상 없음",
  ACTION_REQUIRED: "별도 조치 필요",
};

export function deletionStatusLabel(status: string) {
  return Object.hasOwn(statusLabels, status) ? statusLabels[status] : "확인할 수 없음";
}

export function socialDeletionStatus(fields: SocialDeletionFields, fallbackProvider?: string): SocialDeletionStatus | undefined {
  const legacyApple = fields.appleStatus && fields.appleStatus !== "NOT_APPLICABLE";
  const provider = fields.provider ?? (legacyApple ? "APPLE" : fallbackProvider) ?? null;
  const status = fields.socialStatus ?? (legacyApple ? fields.appleStatus : null) ??
    (provider && provider !== "GUEST" && fields.socialUnlinked === false ? "ACTION_REQUIRED" : null);
  return status ? { provider, status } : undefined;
}

export function appleDeletionIsPending(progress: SocialDeletionFields & { localStatus: string }, receiptProvider?: string) {
  if (typeof progress?.localStatus !== "string") throw new Error("Invalid deletion status");
  const social = socialDeletionStatus(progress, receiptProvider);
  const provider = social?.provider ?? progress.provider ?? receiptProvider;
  return provider === "APPLE" && (
    progress.localStatus === "ACCEPTED_PENDING" ||
    progress.localStatus === "LOCAL_DELETED" && social?.status === "PENDING"
  );
}

export function socialDeletionCompletionParams(result?: SocialDeletionStatus) {
  const params = new URLSearchParams({ accountDeleted: "1" });
  if (result?.status === "PENDING" || result?.status === "ACTION_REQUIRED") {
    params.set("socialStatus", result.status);
    if (result.provider && Object.hasOwn(settings, result.provider)) params.set("socialProvider", result.provider);
  }
  return params;
}

export function socialDeletionFromParams(params: URLSearchParams): SocialDeletionStatus | undefined {
  const status = params.get("socialStatus");
  const provider = params.get("socialProvider");
  return status === "PENDING" || status === "ACTION_REQUIRED"
    ? { provider: provider && Object.hasOwn(settings, provider) ? provider : null, status }
    : undefined;
}

export function socialDeletionGuidance(result: SocialDeletionStatus, hasReceipt: boolean) {
  const url = result.provider && Object.hasOwn(settings, result.provider) ? settings[result.provider] : undefined;
  if (result.status === "PENDING") return hasReceipt
    ? { message: "소셜 연결을 해제하고 있습니다. 잠시 후 상태를 새로고침해 주세요." }
    : { message: "소셜 연결을 해제하고 있습니다. 잠시 후 소셜 계정 설정에서 연결 상태를 확인해 주세요.", url };
  if (result.status !== "ACTION_REQUIRED") return undefined;
  return {
    message: "소셜 계정 설정에서 Reelstamp 연결을 직접 해제해 주세요.",
    url,
  };
}

export const appleReauthenticationMessage = "새 본인 확인이 필요합니다. Apple 로그인을 다시 시작해 주세요.";
export const appleDeletionPendingMessage = "이전 Apple 연결을 해제하고 있습니다. 잠시 후 Apple 로그인을 다시 시도해 주세요.";
export const appleDeletionStatusUnavailableMessage = "이전 Apple 탈퇴 상태를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.";
export type AppleDeletionLoginBlock = "SOCIAL_DELETION_PENDING" | "APPLE_DELETION_STATUS_UNAVAILABLE";
export const socialDeletionPendingMessage = "이전 탈퇴의 소셜 연결 해제가 진행 중입니다. 잠시 후 로그인을 다시 시도해 주세요.";
